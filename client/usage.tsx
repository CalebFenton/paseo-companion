import type {
  PluginButtonContentProps,
  PluginHostProps,
  PluginPopoverProps,
  PluginSidebarItemProps,
  PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import type { FunctionComponent, ReactNode } from "react";
import { Text, View } from "react-native";
import { joinParts, usd } from "../shared/format";
import type { AccountView } from "../shared/usage";
import { AccountMark } from "./account-mark";
import { FooterRows } from "./footer";
import { useLiveState } from "./live-store";
import { Page, PopoverFrame, type PopoverLink, ReadStatus, styles, type Themed, TonedText } from "./ui";
import { PeekLogin, usageFooterRows } from "./usage-footer";
import { AccountCard, ProfilesLine } from "./usage-card";
import { AccountRow } from "./usage-row";
import { listProblems, type UsageStore } from "./usage-store";

export const USAGE_SCREEN = "usage";

/** Paseo places a popover from its measured size, so the body needs a definite width; compact layouts are full-width sheets. */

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

/** A usage popover: `UsageStatus` pinned above `children`. */
function PopoverBody({
  store,
  theme,
  layout,
  open,
  children,
}: PluginHostProps & { store: UsageStore; open: PopoverLink | null; children: ReactNode }) {
  const header = (
    <UsageStatus store={store} theme={theme}>
      <Text style={styles(theme).strong}>Usage</Text>
    </UsageStatus>
  );
  return (
    <PopoverFrame theme={theme} layout={layout} header={header} open={open}>
      {children}
    </PopoverFrame>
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
      <PopoverBody {...props} store={store} open={null}>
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
  "Logo: vendor. Bar: weekly limit used · paler: where it ends at this pace · │ now in the week. ↓ resets unused soon · ↑ runs out early · ⟲ banked resets";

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
 * The footer values' popover (a sheet on phones): each vendor with several logins, its logins in the
 * order to use them, then the other vendors, then a link to the screen.
 */
function createUsagePopover(store: UsageStore) {
  return function UsagePopover(props: PluginPopoverProps) {
    const { snapshot } = useLiveState(store);
    const s = styles(props.theme);
    const accounts = new Map((snapshot?.accounts ?? []).map((account) => [account.id, account]));
    const listed = (ids: readonly string[], named: (account: AccountView) => string) =>
      ids.flatMap((id) => {
        const account = accounts.get(id);
        return account ? [<PeekLogin key={id} theme={props.theme} account={account} name={named(account)} />] : [];
      });
    const peek = snapshot?.sidebar.peek ?? { groups: [], others: [] };
    return (
      <PopoverBody
        {...props}
        store={store}
        open={{
          label: "Open Usage",
          onPress: () => {
            props.close();
            props.openScreen({ screenId: USAGE_SCREEN });
          },
        }}
      >
        {peek.groups.map((group) => (
          <View key={group.vendor} style={{ gap: 8 }}>
            <View style={s.label}>
              <AccountMark theme={props.theme} account={group} />
              <Text style={s.muted}>{`${group.vendor} · in the order to use them`}</Text>
            </View>
            {listed(group.accountIds, (account) => account.short ?? account.label)}
          </View>
        ))}
        {peek.others.length > 0 ? (
          <View style={{ ...s.section, gap: 8 }}>
            <Text style={s.muted}>{peek.groups.length > 0 ? "Other vendors" : "Vendors"}</Text>
            {listed(peek.others, (account) => account.vendor)}
          </View>
        ) : null}
      </PopoverBody>
    );
  };
}

/** The sidebar footer item: see `usageFooterRows`. */
export function createUsageFooter(store: UsageStore): FunctionComponent<PluginSidebarItemProps> {
  const Popover = createUsagePopover(store);
  return function UsageFooter(item: PluginSidebarItemProps) {
    const { snapshot, error } = useLiveState(store);
    const rows = usageFooterRows({ theme: item.theme, item, snapshot, failed: error !== null, Popover, open: { screenId: USAGE_SCREEN } });
    return <FooterRows item={item} rows={rows} />;
  };
}
