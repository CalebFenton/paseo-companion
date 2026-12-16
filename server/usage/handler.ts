import type { RpcInput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { UsageView, usageRpc } from "../../shared/usage";
import { type CachedRead, createCachedRead } from "../cached-read";
import { profileForProvider } from "./agents";
import { agentDbPath, listProfiles, readPinnedIdentity, runOmpUsage } from "./omp";
import { hasApiKeyLogins } from "./omp-schema";
import { readProfileSpend } from "./spend";
import { buildUsageView } from "./view";

const USAGE_MAX_AGE_MS = 120_000;
/** A manual refresh still reuses a run this fresh, so repeated presses cost nothing. */
const REFRESH_MAX_AGE_MS = 10_000;
const CONFIG_MAX_AGE_MS = 30_000;

type Paseo = PluginHandlerContext["paseo"];

/**
 * Reads every omp profile, Paseo's own usage sources, and the pins of agents whose account omp picks
 * per session, into the usage view. `changed` runs after each omp run and each answer from Paseo's
 * sources, so subscribers may see something new. Paseo's sources answer all at once and wait on the
 * slowest, so a view serves their last answer while a newer one comes; only the first read waits.
 */
export function createUsageHandler(changed: () => void, onView?: (view: UsageView, now: number) => void) {
  const config = createCachedRead<unknown>();
  const paseoUsage = createCachedRead<unknown>({ settled: changed });
  const ompRuns = new Map<string, CachedRead<unknown>>();

  const runOmp = async (profile: string, maxAgeMs: number) => {
    const run = ompRuns.get(profile) ?? createCachedRead<unknown>({ settled: changed });
    ompRuns.set(profile, run);
    return run.get(maxAgeMs, async () => runOmpUsage(profile));
  };
  const readProviders = async (paseo: Paseo) => {
    const read = async () =>
      paseo.config.get().then(
        ({ config: daemon }) => daemon.providers,
        (error: unknown) => {
          console.error("Reading provider config failed", error);
          throw error;
        },
      );
    return (await config.get(CONFIG_MAX_AGE_MS, read)).value;
  };
  const askPaseo = async (paseo: Paseo, maxAgeMs: number) => paseoUsage.get(maxAgeMs, async () => paseo.providers.listUsage());

  return {
    view: async ({ agents, refresh }: RpcInput<typeof usageRpc>, { paseo }: PluginHandlerContext): Promise<UsageView> => {
      const now = Date.now();
      const maxAgeMs = refresh ? REFRESH_MAX_AGE_MS : USAGE_MAX_AGE_MS;
      const asking = askPaseo(paseo, maxAgeMs);
      const [providers, paseoRead, profiles] = await Promise.all([
        agents.length > 0 ? readProviders(paseo) : undefined,
        paseoUsage.latest() ?? asking,
        Promise.all(
          listProfiles().map(async (profile) => {
            const { value, error } = await runOmp(profile, maxAgeMs);
            const spend = hasApiKeyLogins(value) ? readProfileSpend(profile, now) : undefined;
            return { profile, usage: value, spend, error };
          }),
        ),
      ]);
      const view = buildUsageView({
        profiles,
        paseoUsage: paseoRead.value,
        paseoError: paseoRead.error,
        providers,
        env: process.env,
        agents,
        now,
        pinnedIdentity: (profile, provider, sessionId) => readPinnedIdentity(agentDbPath(profile), provider, sessionId),
      });
      onView?.(view, now);
      return view;
    },

    /** Rereads the quota an agent's turn drew from: its omp profile's, else Paseo's own sources'. */
    afterTurn: async (provider: string, paseo: Paseo): Promise<void> => {
      const profile = profileForProvider(provider, await readProviders(paseo), process.env);
      if (profile === null) await askPaseo(paseo, REFRESH_MAX_AGE_MS);
      else await runOmp(profile, REFRESH_MAX_AGE_MS);
    },
  };
}
