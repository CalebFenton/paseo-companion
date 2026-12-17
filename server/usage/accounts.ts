import { hashAccountKey, usedPctOf } from "@getpaseo/plugin/server/usage";
import { DAY_MS, epoch, HOUR_MS, plural } from "../../shared/format";
import type { Tone } from "../../shared/tone";
import { type BalanceUnit, balanceUnitSchema } from "../../shared/usage";
import { type OmpIdentity, type OmpLimit, type OmpLogin, type OmpOutput, ompOutputSchema, type OmpReport } from "./omp-schema";
import { PROVIDERS, providerName } from "./providers";
import type { ProfileSpend } from "./spend";
import { balanceTone, toneOf, usageTone } from "./tones";

/** A login stored in one profile that omp can draw quota from. */
export interface ProfileLogin extends OmpIdentity {
  /** Id of the merged account. */
  account: string;
}

export interface Window {
  id: string;
  label: string;
  shortLabel: string;
  usedPct: number;
  tone: Tone;
  resetsAt: number | null;
  durationMs: number | null;
  /** Epoch milliseconds when it reaches 100% before resetting, at its pace so far; the source's estimate until the view's. */
  runsOutAt: number | null;
  /** Primary rationed limit (account-wide or a top-level model-group pool), not an extra sub-pool. */
  summary: boolean;
  /** Lowercase model substrings this window applies to; null when it applies to every model on the account. */
  models: readonly string[] | null;
}

export interface Balance {
  id: string;
  label: string;
  /** Optional rolling window wording appended to spend-only balances: "7d". */
  period?: string | undefined;
  usedPct: number | null;
  tone: Tone;
  resetsAt: number | null;
  unit: BalanceUnit;
  used: number | null;
  limit: number | null;
  remaining: number | null;
}

/** One banked limit reset: redeeming it clears the windows it names at once. */
export interface BankedReset {
  /** Window ids it clears; null where the source does not say, as Codex's, whose resets clear its only limit. */
  clears: string[] | null;
  /** Redeemable now; others wait their turn, or for a limit to be reached. */
  usable: boolean;
  /** Epoch milliseconds. */
  expiresAt: number | null;
}

export interface Account {
  id: string;
  provider: string;
  vendor: string;
  label: string;
  organization: string | null;
  plan: string | null;
  profiles: string[];
  fetchedAt: number | null;
  problem: string | null;
  windows: Window[];
  balances: Balance[];
  /** One per reset still banked. */
  resets: BankedReset[];
}

export interface ProfileUsage {
  profile: string;
  /** Last successful `omp usage --json` output; absent until omp has answered once. */
  usage?: unknown;
  /** Rolling 7-day spend from local session transcripts, for profiles holding API keys. */
  spend?: ProfileSpend | undefined;
  /** Why the latest omp run failed; null when it succeeded. */
  error: string | null;
}

export interface Accounts {
  accounts: Account[];
  /** Usable logins by profile, for working out which one a session draws from. */
  logins: Record<string, ProfileLogin[]>;
  errors: { profile: string; message: string }[];
}

/**
 * Stable id for the quota a login meters: shared by the same login in several profiles and kept
 * across token rotation. Logins without any identity stay unique to their profile, numbered
 * among themselves so adding another login does not renumber them.
 */
function accountKey(identity: OmpIdentity, anonymous: () => string): string {
  const who = identity.email?.toLowerCase() ?? identity.accountId ?? identity.projectId ?? anonymous();
  return hashAccountKey([identity.provider, who, identity.orgId ?? ""].join("|"));
}

/** omp's own order: report metadata, then the first limit scope that names the account. */
function reportIdentity({ provider, metadata, limits }: OmpReport): OmpIdentity {
  const scoped = (key: "accountId" | "projectId" | "orgId") => limits.find((limit) => limit.scope[key])?.scope[key];
  return {
    provider,
    email: metadata.email,
    accountId: metadata.accountId ?? scoped("accountId"),
    projectId: metadata.projectId ?? scoped("projectId"),
    orgId: metadata.orgId ?? scoped("orgId"),
    orgName: metadata.orgName,
  };
}

function organizationOf({ provider, email, orgName }: OmpIdentity): string | null {
  // Anthropic names every personal organization "<email>'s Organization".
  if (!orgName || orgName === `${email}'s Organization` || PROVIDERS[provider]?.orgNameIsPlan) return null;
  return orgName;
}

/** omp's precedence for the used fraction of a limit. */
function resolveUsedFraction({ used, limit, unit, usedFraction, remainingFraction }: OmpLimit["amount"]): number | null {
  if (usedFraction !== undefined) return usedFraction;
  if (used !== undefined && limit !== undefined && limit > 0) return used / limit;
  if (unit === "percent" && used !== undefined) return used / 100;
  if (remainingFraction !== undefined) return Math.max(0, 1 - remainingFraction);
  return null;
}

/** A plan as its source names it, spaced: "max 20x" for "max_20x". */
export function planLabel(plan: string | null | undefined): string | null {
  return plan?.replaceAll("_", " ") ?? null;
}

/** One unit for every window, "7d" whether omp calls it "7d" or "1w"; omp's own id without a duration. */
function windowLabel(id: string, durationMs: number | undefined): string {
  if (durationMs === undefined || durationMs <= 0) return id;
  if (durationMs % DAY_MS === 0) return `${durationMs / DAY_MS}d`;
  return durationMs % HOUR_MS === 0 ? `${durationMs / HOUR_MS}h` : id;
}

function readBalance({ id, label, window, amount, status }: OmpLimit, unit: BalanceUnit): Balance {
  const { used, limit, remaining } = amount;
  const usedPct = usedPctOf(used, limit);
  return {
    id,
    label,
    usedPct,
    tone: toneOf(balanceTone(usedPct, remaining), status),
    resetsAt: window?.resetsAt ?? null,
    unit,
    used: used ?? null,
    limit: limit ?? null,
    remaining: remaining ?? null,
  };
}

function readWindow({ id, label, scope, window, status }: OmpLimit, fraction: number, modelPools: boolean): Window {
  const usedPct = fraction * 100;
  const modelFamily = modelPools ? (scope.tier ?? null) : null;
  return {
    id,
    label,
    shortLabel: modelFamily ?? (window ? windowLabel(window.id, window.durationMs) : id.slice(id.indexOf(":") + 1)),
    usedPct,
    tone: toneOf(usageTone(usedPct), status),
    resetsAt: window?.resetsAt ?? null,
    durationMs: window?.durationMs ?? null,
    runsOutAt: null,
    summary: modelFamily === null,
    models: modelFamily === null ? null : [modelFamily.toLowerCase()],
  };
}

function readLimits(limits: readonly OmpLimit[], modelPools: boolean): Pick<Account, "windows" | "balances"> {
  const windows: Window[] = [];
  const balances: Balance[] = [];
  for (const limit of limits) {
    // A cap of zero grants nothing to use, such as Codex's spend cap without purchased credits, which omp reports as 100% used.
    if (limit.amount.limit === 0) continue;
    const fraction = resolveUsedFraction(limit.amount);
    const unit = balanceUnitSchema.safeParse(limit.amount.unit).data;
    // Money and counts are balances unless omp meters them over a window.
    if (unit && !(limit.window && fraction !== null)) balances.push(readBalance(limit, unit));
    else if (fraction !== null) windows.push(readWindow(limit, fraction, modelPools));
  }
  return { windows, balances };
}

/** Credits a login no longer holds. */
const SPENT_CREDITS: Record<string, true> = { redeemed: true, expired: true };

/** One entry per reset still banked: a credit can hold several. */
function readResets(credits: OmpReport["resetCredits"]): BankedReset[] {
  return (credits?.credits ?? []).flatMap((credit) => {
    if (SPENT_CREDITS[credit.status ?? ""]) return [];
    const reset: BankedReset = {
      clears: credit.clears ?? null,
      usable: credit.usable !== false,
      expiresAt: epoch(credit.expiresAt),
    };
    return Array.from({ length: Math.min(100, Math.max(0, Math.floor(credit.remainingCount ?? 1))) }, () => reset);
  });
}

/** Rolling 7-day spend balance for an API-key pool with no vendor quota API. */
function apiKeyBalance(provider: string, spend: ProfileSpend | undefined): Balance {
  const entry = spend?.[provider];
  const tokensOnly = entry?.costUsd === 0 && entry.tokens > 0;
  return {
    id: `${provider}:spend:7d`,
    label: "Spend (7d)",
    period: "7d",
    usedPct: null,
    tone: "ok",
    resetsAt: null,
    unit: tokensOnly ? "tokens" : "usd",
    used: tokensOnly ? entry.tokens : (entry?.costUsd ?? 0),
    limit: null,
    remaining: null,
  };
}

function getOrCreateAccount(accounts: Map<string, Account>, profile: string, identity: OmpIdentity, id: string): Account {
  const account: Account = accounts.get(id) ?? {
    id,
    provider: identity.provider,
    vendor: providerName(identity.provider),
    label: identity.email ?? identity.accountId ?? identity.projectId ?? profile,
    organization: null,
    plan: null,
    profiles: [],
    fetchedAt: null,
    problem: null,
    windows: [],
    balances: [],
    resets: [],
  };
  accounts.set(id, account);
  account.organization ??= organizationOf(identity);
  if (!account.profiles.includes(profile)) account.profiles.push(profile);
  return account;
}

function applyReports(
  reports: readonly OmpReport[],
  accountFor: (identity: OmpIdentity, forcedId?: string) => Account,
  usable: ProfileLogin[],
): Set<string> {
  const reported = new Set<string>();
  for (const report of reports) {
    reported.add(report.provider);
    const identity = reportIdentity(report);
    const account = accountFor(identity);
    usable.push({ ...identity, account: account.id });
    if (account.fetchedAt !== null && account.fetchedAt >= report.fetchedAt) continue;
    Object.assign(account, {
      ...readLimits(report.limits, PROVIDERS[report.provider]?.modelPools === true),
      plan: planLabel(report.metadata.planType),
      resets: readResets(report.resetCredits),
      fetchedAt: report.fetchedAt,
      problem: null,
    } satisfies Partial<Account>);
  }
  return reported;
}

function applyUnreported(
  unreported: readonly OmpLogin[],
  accountFor: (identity: OmpIdentity, forcedId?: string) => Account,
  usable: ProfileLogin[],
): Map<string, number> {
  const apiKeyCounts = new Map<string, number>();
  for (const login of unreported) {
    if (login.type === "api_key") {
      apiKeyCounts.set(login.provider, (apiKeyCounts.get(login.provider) ?? 0) + 1);
      continue;
    }
    const account = accountFor(login);
    usable.push({ ...login, account: account.id });
    if (account.fetchedAt === null) account.problem ??= "omp has no usage report for this login.";
  }
  return apiKeyCounts;
}

function readProfileOutput(
  accounts: Map<string, Account>,
  { profile, spend }: Pick<ProfileUsage, "profile" | "spend">,
  output: OmpOutput,
  now?: number,
): ProfileLogin[] {
  let anonymous = 0;
  const accountFor = (identity: OmpIdentity, forcedId?: string) =>
    getOrCreateAccount(accounts, profile, identity, forcedId ?? accountKey(identity, () => `${profile}#${anonymous++}`));
  const usable: ProfileLogin[] = [];
  const reported = applyReports(output.reports, accountFor, usable);
  const apiKeyCounts = applyUnreported(output.accountsWithoutUsage, accountFor, usable);

  for (const [provider, count] of apiKeyCounts) {
    if (reported.has(provider)) continue;
    const account = accountFor({ provider }, hashAccountKey([provider, "api_key", profile].join("|")));
    usable.push({ provider, account: account.id });
    Object.assign(account, {
      plan: plural(count, "API key"),
      balances: [apiKeyBalance(provider, spend)],
      fetchedAt: output.generatedAt ?? now ?? null,
      problem: null,
    } satisfies Partial<Account>);
  }
  for (const login of output.disabledCredentials) {
    const account = accountFor(login);
    if (account.fetchedAt !== null) continue;
    account.problem = `omp disabled this login${login.cause ? ` (${login.cause})` : ""}. Sign in again with \`omp --profile ${profile}\`.`;
  }
  return usable;
}

/** Turns per-profile `omp usage --json` outputs into one list of accounts. */
export function readAccounts(profiles: readonly ProfileUsage[], now?: number): Accounts {
  const accounts = new Map<string, Account>();
  const logins: Accounts["logins"] = {};
  const errors: Accounts["errors"] = [];

  for (const entry of profiles) {
    const { profile, usage, error } = entry;
    if (error) errors.push({ profile, message: error });
    if (usage === undefined) continue;
    const output = ompOutputSchema.safeParse(usage);
    if (!output.success) {
      errors.push({ profile, message: "omp usage output was not recognized" });
      continue;
    }
    logins[profile] = readProfileOutput(accounts, entry, output.data, now);
  }

  return { accounts: [...accounts.values()], logins, errors };
}
