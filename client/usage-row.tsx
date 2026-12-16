import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { joinParts, percent } from "../shared/format";
import { worstTone } from "../shared/tone";
import { type AccountView, limitText, type Summary, type WindowView, windowState } from "../shared/usage";
import { AccountMark } from "./account-mark";
import { AccountCard, useResetWording, WindowMeter } from "./usage-card";
import { emphasis, Meter, styles, type Themed, TonedText } from "./ui";

/** The Usage screen's columns on wide layouts; phones stack the bar under the name. */
const NAME_COLUMN = 250;
const STATE_COLUMN = 120;

/** Under a row's bar: what its fullest weekly limit does next, worded by `when` as of now; else its first balance. */
export function nextStep(account: AccountView, weekly: WindowView | undefined, when: (time: number) => string): Summary | null {
  if (account.problem) return { text: account.problem, tone: "warning", accent: false };
  const resetsAt = weekly?.resetsAt ?? null;
  if (weekly === undefined || resetsAt === null) {
    const [balance] = account.balances;
    return balance ? { text: balance.text, tone: balance.tone, accent: false } : null;
  }
  const resets = when(resetsAt);
  if (weekly.outlook === "unused") return { text: `${percent(100 - weekly.usedPct)} resets unused ${resets}`, tone: "ok", accent: true };
  if (weekly.outlook === "reached") return { text: `full · back ${resets}`, tone: "danger", accent: false };
  if (weekly.outlook === "runsOut" && weekly.runsOutAt !== null) {
    return { text: `runs out ${when(weekly.runsOutAt)} · resets ${resets}`, tone: "warning", accent: false };
  }
  return { text: `resets ${resets}`, tone: "ok", accent: false };
}

/** A row's banked-reset badge: redeem one now, else what is banked, by what it clears: "⟲ 1 full · 2 fable". */
function resetsBadge(account: AccountView): Summary | null {
  if (account.redeem) return { text: "⟲ unlock now", tone: "ok", accent: true };
  if (account.resets.length === 0) return null;
  const banked = joinParts(account.resets.map(({ count, scope }) => `${count} ${scope}`));
  return { text: `⟲ ${banked}`, tone: worstTone(account.resets.map((group) => group.tone)), accent: false };
}

/** The row's share used: its fullest weekly limit's `windowState`, else the first balance's share. */
export function usedText(account: AccountView, weekly: WindowView | undefined): string {
  if (weekly) return windowState(weekly);
  return account.usedPct === null ? "–" : percent(account.usedPct);
}

/** The row's bar: its fullest weekly limit, else its first balance's share; none without either. */
export function RowMeter({ theme, account, weekly, now }: Themed & { account: AccountView; weekly: WindowView | undefined; now: number }) {
  const [balance] = account.balances;
  if (weekly) return <WindowMeter theme={theme} window={weekly} now={now} height={8} />;
  if (balance && account.usedPct !== null) return <Meter theme={theme} fraction={account.usedPct / 100} tone={balance.tone} height={8} />;
  return null;
}

/** The bar, then what the weekly limit does next and whatever else stops the account. */
function RowBar({
  theme,
  account,
  weekly,
  now,
  next,
  extras,
}: Themed & { account: AccountView; weekly: WindowView | undefined; now: number; next: Summary | null; extras: readonly string[] }) {
  return (
    <View style={{ flex: 1, gap: 4 }}>
      <RowMeter theme={theme} account={account} weekly={weekly} now={now} />
      <Text style={{ fontSize: styles(theme).muted.fontSize }} numberOfLines={1}>
        {next ? <Text style={emphasis(theme, next.tone, next.accent, theme.colors.foregroundMuted)}>{next.text}</Text> : null}
        {extras.length > 0 ? <Text style={styles(theme).muted}>{`${next ? " · " : ""}${extras.join(" · ")}`}</Text> : null}
      </Text>
    </View>
  );
}

function RowName({ theme, account, compact }: Themed & { account: AccountView; compact: boolean }) {
  const s = styles(theme);
  return (
    <View style={{ width: compact ? undefined : NAME_COLUMN, flex: compact ? 1 : undefined }}>
      <View style={s.label}>
        <AccountMark theme={theme} account={account} />
        <Text style={{ ...s.text, flexShrink: 1 }} numberOfLines={1}>
          {account.label}
        </Text>
      </View>
      <Text style={s.muted} numberOfLines={1}>
        {account.heading}
      </Text>
    </View>
  );
}

function RowState({
  theme,
  account,
  state,
  badge,
  compact,
}: Themed & { account: AccountView; state: string; badge: Summary | null; compact: boolean }) {
  return (
    <View style={{ width: compact ? undefined : STATE_COLUMN, alignItems: "flex-end", gap: 2 }}>
      <Text
        style={{
          fontSize: styles(theme).value.fontSize,
          fontVariant: ["tabular-nums"],
          ...emphasis(theme, account.tone, account.accent, theme.colors.foreground),
        }}
      >
        {state}
      </Text>
      {badge ? (
        <TonedText theme={theme} tone={badge.tone} accent={badge.accent}>
          {badge.text}
        </TonedText>
      ) : null}
    </View>
  );
}

/**
 * One account per row: its name; its fullest weekly limit as a bar, with where that ends at this pace
 * and how far through the week it is; under the bar, when that limit resets or runs out, and any
 * other limit stopping it now; on the right, the share used and its banked resets. A press shows
 * every limit and reset.
 */
export function AccountRow({ account, theme, compact }: Themed & { account: AccountView; compact: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const { now, when } = useResetWording();
  const weekly = account.windows.find((window) => window.id === account.fullestWeekly);

  // Under the bar: what the weekly limit does next, then whatever else stops the account.
  const next = nextStep(account, weekly, when);
  const extras = [
    ...account.windows.filter((window) => window.weekly && window !== weekly),
    ...account.windows.filter((window) => window.stopsNow),
  ].map((window) => limitText(window));

  const state = usedText(account, weekly);
  const badge = resetsBadge(account);
  const bar = <RowBar theme={theme} account={account} weekly={weekly} now={now} next={next} extras={extras} />;
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${account.title}: ${joinParts([state, next?.text ?? null, ...extras, badge?.text ?? null])}`}
        onPress={() => setExpanded(!expanded)}
        style={{ paddingVertical: 10, gap: 8 }}
      >
        <View style={{ ...styles(theme).row, gap: 14 }}>
          <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={14} color={theme.colors.foregroundMuted} />
          <RowName theme={theme} account={account} compact={compact} />
          {compact ? null : bar}
          <RowState theme={theme} account={account} state={state} badge={badge} compact={compact} />
        </View>
        {compact ? bar : null}
      </Pressable>
      {expanded ? (
        <View style={{ paddingLeft: 28, paddingBottom: 12 }}>
          <AccountCard theme={theme} account={account} named={false} />
        </View>
      ) : null}
    </View>
  );
}
