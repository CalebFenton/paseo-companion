import type { PluginButtonContentProps, PluginHostProps, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { joinParts, usd } from "../shared/format";
import { AccountMark, WeeklyStrip } from "./account-mark";
import { useLiveState } from "./live-store";
import { Page, ReadStatus, styles, type Themed, TonedText } from "./ui";
import { AccountCard, ProfilesLine } from "./usage-card";
import { AccountRow } from "./usage-row";
import { listProblems, type UsageStore } from "./usage-store";

export const USAGE_SCREEN = "usage";

/** Paseo places a popover from its measured size, so the body needs a definite width; compact layouts are full-width sheets. */
const POPOVER_WIDTH = 380;

function tokenCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  return value >= 1_000 ? `${Math.round(value / 1_000)}k` : String(value);
}

/** `children` beside one refresh for everything, then read failures. */
function UsageStatus({ store, theme, children }: Themed & { store: UsageStore; children: ReactNode }) {
  const state = useLiveState(store);
  return (
    <ReadStatus
      theme={theme}
      label="Refresh usage"
      refreshing={state.refreshing}
      fetchedAt={state.snapshot?.fetchedAt ?? null}
      onRefresh={() => store.refresh()}
      problems={listProblems(state)}
    >
      {children}
    </ReadStatus>
  );
}

/**
 * Every popover and sheet: `UsageStatus` pinned, then `children`, scrolling when tall. Paseo 0.20
 * hands a popover a bare canvas it bounds, so the body brings its own padding and shrinks to scroll
 * within it; older apps, which phones may still run, wrap it in their own padded scroll view.
 */
function PopoverBody({ store, theme, layout, children }: PluginHostProps & { store: UsageStore; children: ReactNode }) {
  const s = styles(theme);
  return (
    <View style={{ flexShrink: 1, minHeight: 0, gap: 12, padding: 12, width: layout.compact ? undefined : POPOVER_WIDTH }}>
      <UsageStatus store={store} theme={theme}>
        <Text style={s.strong}>Usage</Text>
      </UsageStatus>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 12 }}>
        {children}
      </ScrollView>
    </View>
  );
}

/** Pill popover: the account this session draws from, its running totals, and where it could move. */
export function createAgentPopover(store: UsageStore) {
  return function AgentUsagePopover(props: PluginButtonContentProps) {
    const { snapshot, agents } = useLiveState(store);
    if (props.context !== "agent" || !snapshot) return null;
    const pill = snapshot.pills[props.agentId];
    const account = snapshot.accounts.find((candidate) => candidate.id === pill?.accountId);
    if (!pill || !account) return null;
    const s = styles(props.theme);
    const agent = agents.get(props.agentId);
    const tokens = agent?.tokens ?? 0;
    const costUsd = agent?.costUsd ?? 0;
    const session = joinParts([
      tokens > 0 ? `${tokenCount(tokens)} tokens` : null,
      costUsd > 0 ? `${usd(costUsd)} (API-equivalent)` : null,
    ]);
    return (
      <PopoverBody {...props} store={store}>
        <AccountCard theme={props.theme} account={account} />
        {session === "" ? null : (
          <View style={{ ...s.section, ...s.row }}>
            <Text style={{ ...s.text, flexShrink: 0 }}>This session</Text>
            <Text style={{ ...s.muted, flexShrink: 1, textAlign: "right" }}>{session}</Text>
          </View>
        )}
        {pill.others.length > 0 ? (
          <View style={s.section}>
            <Text style={s.muted}>Other accounts with room left, in the order to use them</Text>
            {pill.others.map((other) => {
              const view = snapshot.accounts.find((candidate) => candidate.id === other.accountId);
              if (!view) return null;
              return (
                <View key={other.accountId} style={{ gap: 2 }}>
                  <View style={s.row}>
                    <View style={{ ...s.label, flexShrink: 1 }}>
                      <AccountMark theme={props.theme} account={view} />
                      <Text style={{ ...s.text, flexShrink: 1 }} numberOfLines={1}>
                        {view.label}
                      </Text>
                    </View>
                    <TonedText theme={props.theme} tone={other.tone} accent={other.accent}>
                      {other.accent ? `use first · ${other.text}` : other.text}
                    </TonedText>
                  </View>
                  <ProfilesLine theme={props.theme} profiles={view.profiles} />
                </View>
              );
            })}
          </View>
        ) : null}
      </PopoverBody>
    );
  };
}

/** What the row's symbols mean, once, above the list. */
const LEGEND =
  "Logo: vendor · glyph: which login. Bar: weekly limit used · paler: where it ends at this pace · │ now in the week. ↓ resets unused soon · ↑ runs out early · ⟲ banked resets";

/** Every account in the order to use them, so no quota resets unused; one line each, details on a press. */
export function createUsagePage(store: UsageStore) {
  return function UsagePage({ theme, layout }: PluginSurfaceProps) {
    const { snapshot } = useLiveState(store);
    const s = styles(theme);
    return (
      <Page theme={theme} layout={layout} maxWidth={900}>
        <UsageStatus store={store} theme={theme}>
          <Text style={{ ...s.muted, flexShrink: 1 }}>{LEGEND}</Text>
        </UsageStatus>
        <View>
          {(snapshot?.accounts ?? []).map((account) => (
            <AccountRow key={account.id} account={account} theme={theme} compact={layout.compact} />
          ))}
        </View>
      </Page>
    );
  };
}

/**
 * The sidebar footer row's trailing slot: the login about to let quota reset unused, by its mark,
 * with how much and when; else every account's weekly use as a strip of bars.
 */
export function createUsageTrailing(store: UsageStore) {
  return function UsageTrailing({ theme }: Themed) {
    const { snapshot, error } = useLiveState(store);
    if (!snapshot) {
      return (
        <TonedText theme={theme} tone={error ? "danger" : "ok"}>
          {error ? "unavailable" : "…"}
        </TonedText>
      );
    }
    const alarm = snapshot.overview;
    const account = alarm && snapshot.accounts.find((candidate) => candidate.id === alarm.accountId);
    if (!alarm || !account) return <WeeklyStrip theme={theme} accounts={snapshot.accounts} />;
    return (
      <View accessibilityLabel={`${account.title}: ${alarm.text}`} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <AccountMark theme={theme} account={account} size={13} named />
        <TonedText theme={theme} tone="ok" accent>
          {alarm.text}
        </TonedText>
      </View>
    );
  };
}
