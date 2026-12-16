import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { z } from "zod";
import { DAY_MS, HOUR_MS } from "../../shared/format";
import { agentRefSchema } from "../../shared/usage";
import type { ProfileUsage } from "./accounts";
import { buildUsageView } from "./view";

/** omp outputs per profile, Paseo's own usage sources, omp's session pins as `identity_key` by cache key, and Paseo's config and agents. */
const inputSchema = z.object({
  profiles: z.array(z.object({ profile: z.string(), usage: z.unknown().optional(), error: z.string().nullable().default(null) })),
  paseoUsage: z.unknown(),
  pins: z.record(z.string(), z.record(z.string(), z.string())),
  providers: z.unknown(),
  env: z.record(z.string(), z.string()),
  agents: z.array(agentRefSchema),
  now: z.number(),
});
const input = inputSchema.parse(JSON.parse(readFileSync(new URL("../../fixtures/usage.input.json", import.meta.url), "utf8")));

function pinnedIdentity(profile: string, provider: string, sessionId: string): string | null {
  return input.pins[profile]?.[`session:sticky:${provider}:${sessionId}`] ?? null;
}

it("change detector: omp outputs, Paseo's own sources, session pins, Paseo config, and agents give the recorded usage view", async () => {
  const view = buildUsageView({ ...input, paseoError: null, pinnedIdentity });
  await expect(`${JSON.stringify({ view }, null, 2)}\n`).toMatchFileSnapshot("../../fixtures/usage.view.json");
});

const now = 1_000 * DAY_MS;

/** An omp report for a Claude login with one 7-day limit, `usedPct` used, resetting in `resetsInMs`; `resetExpiresInMs` banks a full reset. */
function report(email: string, usedPct: number, resetsInMs: number, resetExpiresInMs?: number) {
  return {
    provider: "anthropic",
    fetchedAt: now,
    limits: [
      {
        id: "anthropic:7d",
        label: "Claude 7 Day",
        scope: {},
        window: { id: "7d", durationMs: 7 * DAY_MS, resetsAt: now + resetsInMs },
        amount: { usedFraction: usedPct / 100, unit: "percent" },
      },
    ],
    metadata: { email },
    resetCredits:
      resetExpiresInMs === undefined
        ? undefined
        : {
            credits: [{ usable: true, expiresAt: new Date(now + resetExpiresInMs).toISOString(), remainingCount: 1, status: "available" }],
          },
  };
}

const READS = {
  /** 70% of the week left, resetting in 12 hours. */
  unused: report("wasting@example.com", 30, 12 * HOUR_MS),
  /** 60% left, resetting in 20 hours: unused too, but later in use order than `unused`. */
  later: report("later@example.com", 40, 20 * HOUR_MS),
  /** Full for 3 more days, with a full reset to unlock it. */
  redeem: report("redeemer@example.com", 100, 3 * DAY_MS, 10 * DAY_MS),
  fine: report("fine@example.com", 20, 3 * DAY_MS),
};

/** The phone's sidebar statement for these reads. */
function compactOf(reads: (keyof typeof READS)[]) {
  const profiles: ProfileUsage[] = [
    {
      profile: "default",
      usage: { reports: reads.map((read) => READS[read]), accountsWithoutUsage: [], disabledCredentials: [] },
      error: null,
    },
  ];
  const { compact } = buildUsageView({
    profiles,
    paseoUsage: undefined,
    paseoError: null,
    providers: undefined,
    env: {},
    agents: [],
    now,
    pinnedIdentity: () => null,
  }).sidebar;
  return compact && [compact.prefix, compact.text].filter((part) => part !== null).join(" ");
}

it("words the phone's sidebar as the soonest quota to reset unused, else the next login with room, else when one is back", () => {
  expect(compactOf(["fine", "later", "redeem", "unused"])).toBe("wasting 70% unused · 12h");
  expect(compactOf(["fine", "later", "redeem"])).toBe("later 60% unused · 20h");
  expect(compactOf(["fine", "redeem"])).toBe("next fine 20%");
  expect(compactOf(["redeem"])).toBe("all full · back 3d");
});

it("collapses API-key credentials into one 7-day spend account per profile and provider", () => {
  const view = buildUsageView({
    profiles: [
      {
        profile: "api-keys",
        usage: {
          generatedAt: now,
          reports: [],
          accountsWithoutUsage: [
            { provider: "anthropic", type: "api_key" },
            { provider: "anthropic", type: "api_key" },
            { provider: "anthropic", type: "api_key" },
          ],
          disabledCredentials: [],
        },
        spend: { anthropic: { costUsd: 14.2, tokens: 250_000 } },
        error: null,
      },
    ],
    paseoUsage: undefined,
    paseoError: null,
    providers: { "omp-keys": { extends: "omp", env: { OMP_PROFILE: "api-keys" } } },
    env: {},
    agents: [{ agentId: "a1", provider: "omp-keys", model: "anthropic/claude-opus-5-5", sessionId: "s1" }],
    now,
    pinnedIdentity: () => null,
  });
  expect(view.accounts).toHaveLength(1);
  expect(view.accounts[0]).toMatchObject({
    vendor: "Claude",
    label: "api-keys",
    plan: "3 API keys",
    problem: null,
    tone: "ok",
    usedPct: null,
  });
  expect(view.accounts[0]?.balances[0]?.text).toBe("$14.20 spent (7d)");
  expect(view.sidebar.usage.chips[0]?.text).toBe("$14.20");
  expect(view.pills["a1"]?.text).toBe("$14.20 spent (7d)");
});
