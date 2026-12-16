import { countdown, joinParts, percent, usd } from "../../shared/format";
import { TONE_RANK } from "../../shared/tone";
import { type AccountView, type Chip, type SidebarView, type Summary, UNREADABLE, type UsageView } from "../../shared/usage";
import { timedState } from "./weekly";

function left(at: number, now: number): string {
  return countdown(at - now, { largest: true });
}

function weeklyOf(account: AccountView): AccountView["windows"][number] | undefined {
  return account.windows.find((window) => window.id === account.fullestWeekly);
}

/** Reached its weekly limit, or stopped now by another, or unread: no room to move a session to. */
function isFull(account: AccountView): boolean {
  return account.problem !== null || weeklyOf(account)?.outlook === "reached" || account.windows.some((window) => window.stopsNow);
}

/** The chip's state and the sentence a screen reader says for it. */
function chipWords(account: AccountView, now: number): { text: string; said: string } {
  if (account.problem !== null) return { text: "no data", said: "no usage data" };
  const weekly = weeklyOf(account);
  if (weekly) {
    const text = timedState(weekly, now);
    const used = `${percent(weekly.usedPct)} of the week used`;
    if (weekly.resetsAt === null) return { text, said: used };
    const time = left(weekly.resetsAt, now);
    if (weekly.outlook === "reached") return { text, said: `full, back in ${time}` };
    if (weekly.outlook === "unused") return { text, said: `${percent(100 - weekly.usedPct)} resets unused in ${time}` };
    return { text, said: weekly.outlook === "runsOut" ? `${used}, runs out early` : used };
  }
  const [balance] = account.balances;
  if (!balance) return { text: "no limits", said: "no limits" };
  if (balance.usedPct !== null) return { text: percent(balance.usedPct), said: balance.text };
  if (balance.used !== null && balance.limit === null && balance.remaining === null) {
    const text = balance.unit === "usd" ? usd(balance.used) : balance.text;
    return { text, said: `${balance.label}: ${balance.text}` };
  }
  return { text: balance.text, said: balance.text };
}

function chip(account: AccountView, now: number): Chip {
  const { text, said } = chipWords(account, now);
  const { id, vendor, short, title, tone, accent } = account;
  return { accountId: id, vendor, short, text, tone, accent, detail: `${title}: ${said}` };
}

/** A vendor row's order: quota about to reset unused first, then most room left; full logins last. */
function byRoomLeft(a: AccountView, b: AccountView): number {
  return (
    Number(b.accent) - Number(a.accent) ||
    Number(isFull(a)) - Number(isFull(b)) ||
    (a.usedPct ?? 100) - (b.usedPct ?? 100) ||
    a.label.localeCompare(b.label)
  );
}

/** "all full · back 3h" when none of `accounts` has room, back when the first weekly limit resets; else null. */
function allFull(accounts: readonly AccountView[], now: number): Summary | null {
  if (!accounts.every((account) => isFull(account))) return null;
  const backs = accounts.flatMap((account) => {
    const resetsAt = weeklyOf(account)?.resetsAt ?? null;
    return resetsAt === null ? [] : [resetsAt];
  });
  const back = backs.length > 0 ? ` · back ${left(Math.min(...backs), now)}` : "";
  return { text: `all full${back}`, tone: "danger", accent: false };
}

/** "tek 57% ↑": the name, where the vendor has several logins, then the state. */
function named(account: AccountView, text: string): string {
  return account.short === null ? text : `${account.short} ${text}`;
}

/** The phone's one statement: see `sidebarSchema.compact`. */
function compactLine(accounts: readonly AccountView[], byVendor: ReadonlyMap<string, AccountView[]>, now: number): SidebarView["compact"] {
  const alarm = accounts.find((account) => account.accent);
  const weekly = alarm && weeklyOf(alarm);
  if (alarm && weekly && weekly.resetsAt !== null) {
    const text = named(alarm, `${percent(100 - weekly.usedPct)} unused · ${left(weekly.resetsAt, now)}`);
    return { prefix: null, vendor: alarm.vendor, text, tone: "ok", accent: true, detail: chip(alarm, now).detail };
  }
  const [vendor, logins] = [...byVendor].reduce((most, entry) => (entry[1].length > most[1].length ? entry : most));
  const next = logins.find((account) => !isFull(account));
  if (next) {
    const { text, tone, accent, detail } = chip(next, now);
    return { prefix: "next", vendor, text: named(next, text), tone, accent, detail: `Next: ${detail}` };
  }
  const full = allFull(logins, now) ?? { text: "all full", tone: "danger", accent: false };
  return { prefix: null, vendor, ...full, detail: `${vendor}: ${full.text}` };
}

function noticeOf(errors: UsageView["errors"]): Summary {
  return errors.length > 0 ? { text: UNREADABLE, tone: "danger", accent: false } : { text: "no logins", tone: "ok", accent: false };
}

/** A vendor's row: its logins by room left, or "all full · back 3h". */
function vendorRow(vendor: string, logins: readonly AccountView[], now: number): SidebarView["groups"][number] {
  const note = allFull(logins, now);
  const chips = note ? [] : logins.toSorted(byRoomLeft).map((account) => chip(account, now));
  const detail = note ? `${vendor}: ${note.text}` : chips.map((one) => one.detail).join("; ");
  return { vendor, chips, note, detail };
}

/**
 * The order of the Usage row's chips, one per single-login vendor. The row shows as many as fit
 * from the front, so those to act on lead: quota to use first, then full, then running out early.
 */
function byUrgency(a: Chip, b: Chip): number {
  return Number(b.accent) - Number(a.accent) || TONE_RANK[b.tone] - TONE_RANK[a.tone];
}

/** The Usage row from its chips or note, with the reads that failed at the end of what it says. */
function usageRow(
  { chips, note, detail }: { chips: Chip[]; note: Summary | null; detail: string | null },
  partial: string | null,
): SidebarView["usage"] {
  const said = note?.text ?? detail ?? chips.map((one) => one.detail).join("; ");
  return { chips, note, detail: joinParts([said, partial === null ? null : `failed: ${partial}`]) };
}

/** The sidebar footer: see `sidebarSchema`. `accounts` are in use order; `errors` the reads that failed. */
export function buildSidebar(accounts: readonly AccountView[], errors: UsageView["errors"], now: number): SidebarView {
  const failures = errors.map(({ source, message }) => `${source}: ${message}`).join("; ");
  const byVendor = new Map<string, AccountView[]>();
  for (const account of accounts.toSorted((a, b) => a.vendor.localeCompare(b.vendor))) {
    byVendor.set(account.vendor, [...(byVendor.get(account.vendor) ?? []), account]);
  }
  const multi = [...byVendor].filter(([, logins]) => logins.length > 1);
  const groups = multi.map(([vendor, logins]) => vendorRow(vendor, logins, now));
  const singles = [...byVendor]
    .flatMap(([, logins]) => (logins.length === 1 ? logins.map((account) => chip(account, now)) : []))
    .toSorted(byUrgency);
  // Without single-login vendors, the first vendor row moves up into the Usage row.
  const lead = singles.length === 0 ? groups.shift() : undefined;
  const partial = accounts.length > 0 && failures !== "" ? failures : null;
  return {
    usage: usageRow(lead ?? { chips: singles, note: accounts.length === 0 ? noticeOf(errors) : null, detail: null }, partial),
    groups,
    partial,
    compact: accounts.length === 0 ? null : compactLine(accounts, byVendor, now),
    peek: {
      groups: multi.map(([vendor]) => ({
        vendor,
        accountIds: accounts.filter((account) => account.vendor === vendor).map(({ id }) => id),
      })),
      others: accounts.filter((account) => byVendor.get(account.vendor)?.length === 1).map(({ id }) => id),
    },
  };
}
