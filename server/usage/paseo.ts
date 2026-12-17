import { hashAccountKey, usedPctOf } from "@getpaseo/plugin/server/usage";
import { z } from "zod";
import { epoch } from "../../shared/format";
import { balanceUnitSchema } from "../../shared/usage";
import { lenientArray } from "../zod";
import { type Account, planLabel } from "./accounts";
import { PROVIDERS, providerName } from "./providers";
import { balanceTone, usageTone } from "./tones";

// Paseo's answer is parsed leniently, as omp's is: one odd entry must not hide the rest.
const toneSchema = z.enum(["default", "ok", "warning", "danger"]).optional().catch(undefined);
const time = z.string().nullable().catch(null);
const count = z.number().nullable().catch(null);

const entrySchema = z.object({
  /** The usage source's id: "claude", "cursor", or the built-in "omp". */
  providerId: z.string(),
  /** "<source label> (<account>)", or the source label alone where the account has no name. */
  displayName: z.string(),
  status: z.enum(["available", "unavailable", "error"]),
  planLabel: z.string().nullable().catch(null),
  fetchedAt: time,
  windows: lenientArray(
    z.object({
      id: z.string(),
      label: z.string(),
      shortLabel: z.string().optional().catch(undefined),
      /** Account-wide; absent for one model family's own pool. */
      summary: z.boolean().optional().catch(undefined),
      usedPct: count,
      resetsAt: time,
      durationSeconds: count,
      runsOutAt: time,
      tone: toneSchema,
    }),
  ),
  balances: lenientArray(
    z.object({
      id: z.string(),
      label: z.string(),
      used: count,
      limit: count,
      remaining: count,
      unit: balanceUnitSchema,
      resetsAt: time,
      tone: toneSchema,
    }),
  ),
  error: z.string().nullable().catch(null),
});
const listSchema = z.object({ providers: lenientArray(entrySchema) }).catch({ providers: [] });

/** omp's provider id by the Paseo usage source reporting the same vendor, so both name it alike. */
const OMP_PROVIDER_BY_SOURCE: Record<string, string> = Object.fromEntries(
  Object.entries(PROVIDERS).flatMap(([provider, { paseoProvider }]) => (paseoProvider ? [[paseoProvider, provider]] : [])),
);

const DISPLAY_NAME = /^(.*) \((.+)\)$/;

/** Window period names used beside a model group in Paseo labels ("Gemini · Weekly", "Weekly · Opus"). */
const PERIOD_LABEL = /^(?:weekly|daily|monthly|session|\d+[hdw])$/i;

/**
 * Lowercase model substrings a Paseo window applies to, or null when it is account-wide.
 * Handles both "<Group> · <Period>" (Antigravity: "Gemini · Weekly", "Claude and GPT · 5h")
 * and "<Period> · <Model>" (Claude Code: "Weekly · Opus").
 */
function windowModels(label: string, summary: boolean | undefined): readonly string[] | null {
  const parts = label
    .split(" · ")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    const [first = "", second = ""] = parts;
    let group: string | null = null;
    if (PERIOD_LABEL.test(first)) group = second;
    else if (PERIOD_LABEL.test(second)) group = first;
    if (group !== null) {
      const tokens = group
        .split(/\band\b|[,/&]/i)
        .map((part) => part.trim().toLowerCase())
        .filter((part) => part.length > 0);
      if (tokens.length > 0) return tokens;
    }
  }
  return summary ? null : [label.toLowerCase()];
}

/** Paseo's built-in omp source: it reads the logins this plugin reads from omp itself, without their profiles or banked resets. */
const OMP_SOURCE = "omp";

/**
 * The accounts in `paseo.providers.listUsage()`, as Paseo gave it, less the built-in omp source's:
 * what Paseo's own usage sources read, such as Claude Code's or Cursor's sign-in. `provider` is
 * the source's id, which is also the id of the Paseo provider whose agents draw from it.
 */
export function readPaseoAccounts(listed: unknown, now: number): Account[] {
  return listSchema.parse(listed).providers.flatMap((entry): Account[] => {
    if (entry.providerId === OMP_SOURCE) return [];
    const [, sourceLabel = entry.displayName, login] = DISPLAY_NAME.exec(entry.displayName) ?? [];
    const omp = OMP_PROVIDER_BY_SOURCE[entry.providerId];
    const available = entry.status === "available";
    const readAt = epoch(entry.fetchedAt) ?? now;
    // A reset at or before the read is no reset time: Antigravity reports a pool nobody has used yet as resetting at 1970-01-01.
    const upcoming = (at: string | null) => {
      const parsed = epoch(at);
      return parsed !== null && parsed > readAt ? parsed : null;
    };
    return [
      {
        id: hashAccountKey(["paseo", entry.providerId, login ?? ""].join("|")),
        provider: entry.providerId,
        vendor: omp ? providerName(omp) : sourceLabel,
        label: login ?? "Paseo's sign-in",
        organization: null,
        plan: planLabel(entry.planLabel),
        profiles: [],
        fetchedAt: available ? readAt : null,
        problem: available ? null : (entry.error ?? "Paseo has no usage report for this login."),
        windows: entry.windows.flatMap(({ id, label, shortLabel, summary, usedPct, resetsAt, durationSeconds, runsOutAt }) =>
          usedPct === null
            ? []
            : [
                {
                  id,
                  label,
                  shortLabel: shortLabel ?? label,
                  usedPct,
                  tone: usageTone(usedPct),
                  resetsAt: upcoming(resetsAt),
                  durationMs: durationSeconds === null || durationSeconds === 0 ? null : durationSeconds * 1_000,
                  runsOutAt: epoch(runsOutAt),
                  summary: summary === true,
                  models: windowModels(label, summary),
                },
              ],
        ),
        balances: entry.balances.map(({ id, label, used, limit, remaining, unit, resetsAt, tone }) => {
          const usedPct = usedPctOf(used, limit);
          return {
            id,
            label,
            usedPct,
            tone: balanceTone(usedPct, remaining, tone),
            resetsAt: upcoming(resetsAt),
            unit,
            used,
            limit,
            remaining,
          };
        }),
        resets: [],
      },
    ];
  });
}
