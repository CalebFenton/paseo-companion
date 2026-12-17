import { DAY_MS, usd } from "../../shared/format";
import { worstTone } from "../../shared/tone";
import type { AccountView, AgentRef, Summary, UsageView } from "../../shared/usage";
import { type Account, type Balance, type ProfileUsage, readAccounts, type Window } from "./accounts";
import { bindAgents, type DaemonEnv, type PinLookup } from "./agents";
import { runsOutAt } from "./pace";
import { readPaseoAccounts } from "./paseo";
import { buildSidebar } from "./sidebar";
import { shortNames } from "./short-names";
import { byUseOrder, hasDisjointPools, outlookOf, redeemable, resetScope, timedState, weeklyWindows } from "./weekly";

export interface UsageInput {
  /** Every omp profile on disk, default first. */
  profiles: readonly ProfileUsage[];
  /** `paseo.providers.listUsage()`, as Paseo gave it: what its own usage sources read; undefined until it answers once. */
  paseoUsage: unknown;
  /** Why `paseo.providers.listUsage()` failed, when it did. */
  paseoError: string | null;
  /** Paseo's daemon config `providers`, as read; undefined when unread. */
  providers: unknown;
  env: DaemonEnv;
  agents: readonly AgentRef[];
  /** Epoch milliseconds: how soon limits reset and banked resets expire. */
  now: number;
  pinnedIdentity: PinLookup;
}

/** `timedState` of a limit as read. */
function timed(window: Window, now: number): string {
  return timedState({ ...window, outlook: outlookOf(window, now) }, now);
}

/** `timed` after the limit's short name: "7d 26% ↓19h", "5h full 30m". */
function timedLimit(window: Window, now: number): string {
  return `${window.shortLabel} ${timed(window, now)}`;
}

function amount(value: number, unit: Balance["unit"]): string {
  return unit === "usd" ? usd(value) : `${Math.round(value).toLocaleString("en-US")} ${unit}`;
}

function balanceText({ used, limit, remaining, unit, period }: Pick<Balance, "used" | "limit" | "remaining" | "unit" | "period">): string {
  if (used !== null && limit !== null) return `${amount(used, unit)} of ${amount(limit, unit)}`;
  if (remaining !== null) return `${amount(remaining, unit)} left`;
  if (used !== null) return `${amount(used, unit)} spent${period ? ` (${period})` : ""}`;
  return "–";
}

/** A banked reset unused at expiry is lost, so a usable one expiring within this long asks for attention. */
const BANKED_EXPIRY_WARNING_MS = DAY_MS;

/** Banked resets grouped by what they clear, full ones first. */
function resetGroups(account: Account, now: number): AccountView["resets"] {
  const groups = new Map<string, AccountView["resets"][number]>();
  for (const reset of account.resets) {
    if (reset.expiresAt !== null && reset.expiresAt <= now) continue;
    const scope = resetScope(reset, account);
    const group = groups.get(scope) ?? { scope, count: 0, usable: 0, expiresAt: null, tone: "ok" };
    group.count += 1;
    if (reset.usable) group.usable += 1;
    if (reset.expiresAt !== null && (group.expiresAt === null || reset.expiresAt < group.expiresAt)) group.expiresAt = reset.expiresAt;
    if (reset.usable && reset.expiresAt !== null && reset.expiresAt - now < BANKED_EXPIRY_WARNING_MS) group.tone = "warning";
    groups.set(scope, group);
  }
  return [...groups.values()].toSorted((a, b) => Number(b.scope === "full") - Number(a.scope === "full") || a.scope.localeCompare(b.scope));
}

function matchesModel(window: Window, model: string | null): boolean {
  if (window.models === null) return true;
  if (model === null) return false;
  const lower = model.toLowerCase();
  return window.models.some((token) => lower.includes(token));
}

/** Weekly limits governing `model`: matching pools when a model matches any, else the open pools (if disjoint) or all weekly limits. */
function weeklyFor(account: Account, model: string | null): Window[] {
  const weekly = weeklyWindows(account);
  if (model !== null) {
    const matched = weekly.filter((window) => matchesModel(window, model));
    if (matched.length > 0) return matched;
  }
  if (hasDisjointPools(weekly)) {
    const open = weekly.filter((window) => window.usedPct < 100);
    if (open.length > 0) return open;
  }
  return weekly;
}

/** The limits binding a session on `model`: account-wide windows plus its own model group's pool. */
function bindingWindows(account: Account, model: string | null): Window[] {
  return account.windows.filter((window) => matchesModel(window, model));
}

/** Limits besides the weekly ones that stop a session on `model` now: a reached 5h window, or its model's reached pool. */
function blockingWindows(account: Account, model: string | null): Window[] {
  const weekly = weeklyWindows(account);
  return bindingWindows(account, model).filter((window) => !weekly.includes(window) && window.usedPct >= 100);
}

/** Whether a session on `model` could move to this account now. */
function hasRoom(account: Account, model: string | null, now: number): boolean {
  if (account.problem !== null || blockingWindows(account, model).length > 0) return false;
  const weekly = weeklyFor(account, model);
  if (weekly.length > 0) return weekly.every((window) => outlookOf(window, now) !== "reached");
  return account.balances[0]?.tone !== "danger";
}

/** The weekly limits, then any other limit binding `model` that stops it now, by `timedLimit`; else a balance. */
function summarize(account: Account, model: string | null, now: number): Summary {
  if (account.problem !== null) return { text: "no usage data", tone: "warning", accent: false };
  const weekly = weeklyFor(account, model);
  const shown = [...weekly, ...blockingWindows(account, model)];
  const accent = weekly.some((window) => outlookOf(window, now) === "unused");
  if (shown.length > 0) {
    return {
      text: shown.map((window) => timedLimit(window, now)).join(" · "),
      tone: worstTone(shown.map((window) => window.tone)),
      accent,
    };
  }
  const [balance] = account.balances;
  if (balance) return { text: balanceText(balance), tone: balance.tone, accent };
  return { text: "no limits", tone: "ok", accent };
}

/** The fullest weekly limit for `model`, the gauge's needle. */
function fullestWeekly(account: Account, model: string | null = null): Window | undefined {
  return weeklyFor(account, model).toSorted((a, b) => b.usedPct - a.usedPct)[0];
}

/** A composer pill's text: see `pillSchema`. */
function pillSummary(account: Account, short: string | null, model: string | null, now: number): Summary & { usedPct: number | null } {
  const { tone, accent } = summarize(account, model, now);
  const fullest = fullestWeekly(account, model);
  const [balance] = account.balances;
  let head = "no usage data";
  if (account.problem === null && fullest) head = timed(fullest, now);
  else if (account.problem === null) head = balance ? balanceText(balance) : "no limits";
  const stopping = blockingWindows(account, model).map((window) => timedLimit(window, now));
  const usedPct = account.problem === null ? (fullest?.usedPct ?? balance?.usedPct ?? null) : null;
  return { text: [short === null ? head : `${short} ${head}`, ...stopping].join(" · "), tone, accent, usedPct };
}

/** Short names for each vendor's logins, by account id, where a vendor has several. */
function shortsOf(accounts: readonly Account[]): Map<string, string> {
  const byVendor = Map.groupBy(accounts, (account) => account.vendor);
  return new Map([...byVendor.values()].flatMap((logins) => (logins.length > 1 ? [...shortNames(logins)] : [])));
}

/** The same vendor's login, wherever it was read. */
function loginKey({ vendor, label }: Account): string {
  return `${vendor}|${label.toLowerCase()}`;
}

/**
 * omp's logins, then those only Paseo's own usage sources read. A login both read is omp's, as
 * omp knows its profiles and banked resets, with Paseo's numbers where omp has none.
 */
function mergeAccounts(omp: readonly Account[], paseo: readonly Account[]): Account[] {
  const byLogin = new Map(omp.map((account) => [loginKey(account), account]));
  const merged = [...omp];
  for (const account of paseo) {
    const twin = byLogin.get(loginKey(account));
    if (!twin) merged.push(account);
    else if (twin.problem !== null && account.problem === null) {
      const { windows, balances, plan, fetchedAt } = account;
      Object.assign(twin, { windows, balances, plan: twin.plan ?? plan, fetchedAt, problem: null });
    }
  }
  merged.sort((a, b) => a.vendor.localeCompare(b.vendor) || a.label.localeCompare(b.label));
  return merged;
}

/** One account as the client shows it: its limits worded and judged as of `now`. */
function accountView(account: Account, short: string | null, now: number): AccountView {
  const { id, provider, vendor, label, organization, plan, profiles, fetchedAt, problem } = account;
  const weekly = weeklyWindows(account);
  const stopping = blockingWindows(account, null);
  const fullest = problem === null ? fullestWeekly(account) : undefined;
  const { tone, accent } = summarize(account, null, now);
  return {
    id,
    provider,
    vendor,
    short,
    label,
    organization,
    plan,
    profiles,
    fetchedAt,
    problem,
    title: `${vendor} · ${label}`,
    heading: organization ? `${vendor} · ${organization}` : vendor,
    windows: account.windows.map((window) => ({
      id: window.id,
      label: window.label,
      shortLabel: window.shortLabel,
      usedPct: window.usedPct,
      tone: window.tone,
      resetsAt: window.resetsAt,
      durationMs: window.durationMs,
      runsOutAt: window.runsOutAt,
      outlook: outlookOf(window, now),
      weekly: weekly.includes(window),
      stopsNow: stopping.includes(window),
    })),
    balances: account.balances.map(({ period: _period, ...balance }) => ({
      ...balance,
      text: balanceText({ ...balance, period: _period }),
    })),
    resets: resetGroups(account, now),
    redeem: redeemable(account, now),
    tone,
    accent,
    fullestWeekly: fullest?.id ?? null,
    usedPct: problem === null ? (fullest?.usedPct ?? account.balances[0]?.usedPct ?? null) : null,
  };
}

/** The usage view from raw reads: omp outputs per profile, Paseo's own sources, Paseo config, agents, and omp's session pins. */
export function buildUsageView(input: UsageInput): UsageView {
  const { now } = input;
  const read = readAccounts(input.profiles, now);
  // An account its source reports no limits for has nothing to show. Pace counts from the reading, not from now.
  const accounts = mergeAccounts(read.accounts, readPaseoAccounts(input.paseoUsage, now))
    .filter((account) => account.problem !== null || account.windows.length + account.balances.length > 0)
    .map((account) => ({
      ...account,
      windows: account.windows.map((window) => ({ ...window, runsOutAt: runsOutAt(window, account.fetchedAt, now) })),
    }))
    .toSorted(byUseOrder(now));
  const shorts = shortsOf(accounts);
  const views = accounts.map((account) => accountView(account, shorts.get(account.id) ?? null, now));
  const bound = bindAgents(input, read.logins);
  const pills: UsageView["pills"] = {};
  for (const ref of input.agents) {
    // Paseo's own providers read one sign-in each; only a sole one is surely the agent's.
    const signIns = accounts.filter((account) => account.profiles.length === 0 && account.provider === ref.provider);
    const account = accounts.find((candidate) => candidate.id === bound[ref.agentId]) ?? (signIns.length === 1 ? signIns[0] : undefined);
    if (!account) continue;
    // Same-vendor omp logins with room left, in use order: where this session could move.
    const others = accounts
      .filter(
        (other) =>
          other.provider === account.provider && other.id !== account.id && other.profiles.length > 0 && hasRoom(other, ref.model, now),
      )
      .map((other) => ({ accountId: other.id, ...summarize(other, ref.model, now) }));
    pills[ref.agentId] = { accountId: account.id, ...pillSummary(account, shorts.get(account.id) ?? null, ref.model, now), others };
  }
  const fetched = accounts.flatMap((account) => (account.fetchedAt === null ? [] : [account.fetchedAt]));
  const errors = [
    ...read.errors.map(({ profile, message }) => ({ source: `omp profile ${profile}`, message, profile })),
    ...(input.paseoError ? [{ source: "Paseo", message: input.paseoError }] : []),
  ];
  return {
    accounts: views,
    sidebar: buildSidebar(views, errors, now),
    pills,
    fetchedAt: fetched.length > 0 ? Math.min(...fetched) : null,
    errors,
  };
}
