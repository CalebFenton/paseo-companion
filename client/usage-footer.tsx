import type { PluginPopoverProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import type { FunctionComponent } from "react";
import { Text, View } from "react-native";
import { TONE_RANK } from "../shared/tone";
import { type AccountView, type Chip, type Summary, UNREADABLE, type UsageView } from "../shared/usage";
import { AccountMark } from "./account-mark";
import { brandOf } from "./brands";
import { FitValues, FooterRows, FooterText, type FooterRowSpec, FooterWarning, PeekButton } from "./footer";
import { useLiveState } from "./live-store";
import { styles, type Themed, TonedText } from "./ui";
import { USAGE_SCREEN, UsagePopoverFrame } from "./usage";
import { useResetWording } from "./usage-card";
import { nextStep, RowMeter, usedText } from "./usage-row";
import type { UsageStore } from "./usage-store";

/** One login in the footer: its logo where `logo`, its short name in a neutral color, then its state. */
function ChipValue({ theme, chip, logo }: Themed & { chip: Chip; logo: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      {logo ? <AccountMark theme={theme} account={chip} size={12} named /> : null}
      {chip.short === null ? null : (
        <FooterText theme={theme} color={theme.colors.foregroundMuted}>
          {chip.short}
        </FooterText>
      )}
      <FooterText theme={theme} tone={chip.tone} accent={chip.accent}>
        {chip.text}
      </FooterText>
    </View>
  );
}

function Note({ theme, note }: Themed & { note: Summary }) {
  return (
    <FooterText theme={theme} tone={note.tone} accent={note.accent}>
      {note.text}
    </FooterText>
  );
}

/** Which chips stay when not all fit: quota to use first, then full, then running out early, then the rest. */
function chipRank({ accent, tone }: Chip): number {
  return -(accent ? TONE_RANK.danger + 1 : TONE_RANK[tone]);
}

/** The chips that fit, else the note standing for them. */
function Chips({
  theme,
  chips,
  note,
  logo,
  budget,
  warning,
}: Themed & { chips: readonly Chip[]; note: Summary | null; logo: boolean; budget: number; warning: boolean }) {
  if (note) {
    return (
      <>
        <Note theme={theme} note={note} />
        {warning ? <FooterWarning theme={theme} /> : null}
      </>
    );
  }
  const values = chips.map((chip) => ({
    key: chip.accountId,
    node: <ChipValue theme={theme} chip={chip} logo={logo} />,
    // A vendor row's chips come in the order to keep them; the Usage row's in vendor order, kept by state.
    ...(logo ? { rank: chipRank(chip) } : {}),
  }));
  return <FitValues theme={theme} budget={budget} values={values} warning={warning} />;
}

/** The phone's one statement: "next [logo] tek 57% ↑", the alarm, or "all full · back 3h". */
function CompactLine({ theme, sidebar }: Themed & { sidebar: UsageView["sidebar"] }) {
  const { compact } = sidebar;
  if (!compact) return sidebar.usage.note ? <Note theme={theme} note={sidebar.usage.note} /> : null;
  return (
    <>
      {compact.prefix === null ? null : <FooterText theme={theme}>{compact.prefix}</FooterText>}
      {compact.vendor === null ? null : <AccountMark theme={theme} account={{ vendor: compact.vendor }} size={12} named />}
      <Note theme={theme} note={compact} />
    </>
  );
}

const OPEN_USAGE = { screenId: USAGE_SCREEN };

/**
 * The footer's rows: Usage, with each single-login vendor's state (one statement on phones), then on
 * wide layouts a row per vendor with several logins. The values open the popover, `peek`; a row the screen.
 */
function usageFooterRows(item: PluginSidebarItemProps, snapshot: UsageView | null, failed: boolean, peek: () => void): FooterRowSpec[] {
  const { theme } = item;
  const usage: FooterRowSpec = { id: "usage", icon: "Gauge", label: "Usage", open: OPEN_USAGE, trailing: null };
  if (!snapshot)
    return [
      { ...usage, trailing: failed ? () => <Note theme={theme} note={{ text: UNREADABLE, tone: "danger", accent: false }} /> : null },
    ];
  const { sidebar } = snapshot;
  const compact = item.layout.compact;
  const detail =
    compact && sidebar.compact
      ? [sidebar.compact.detail, sidebar.partial].filter((part) => part !== null).join("; ")
      : sidebar.usage.detail;
  const lead: FooterRowSpec = {
    ...usage,
    trailing: (budget) => (
      <PeekButton detail={detail} onPress={peek}>
        {compact ? (
          <>
            <CompactLine theme={theme} sidebar={sidebar} />
            {sidebar.partial === null ? null : <FooterWarning theme={theme} />}
          </>
        ) : (
          <Chips
            theme={theme}
            chips={sidebar.usage.chips}
            note={sidebar.usage.note}
            logo
            budget={budget}
            warning={sidebar.partial !== null}
          />
        )}
      </PeekButton>
    ),
  };
  if (compact) return [lead];
  return [
    lead,
    ...sidebar.groups.map((group) => ({
      id: `vendor:${group.vendor}`,
      icon: brandOf(group.vendor, theme).icon,
      label: group.vendor,
      open: OPEN_USAGE,
      trailing: (budget: number) => (
        <PeekButton detail={group.detail} onPress={peek}>
          <Chips theme={theme} chips={group.chips} note={group.note} logo={false} budget={budget} warning={false} />
        </PeekButton>
      ),
    })),
  ];
}

/** A login in the popover: its name, bar, and state; under them its login and what happens next. */
function PeekLogin({ theme, account, name }: Themed & { account: AccountView; name: string }) {
  const s = styles(theme);
  const { now, when } = useResetWording();
  const weekly = account.windows.find((window) => window.id === account.fullestWeekly);
  const next = nextStep(account, weekly, when);
  return (
    <View
      accessible
      accessibilityLabel={`${account.title}: ${usedText(account, weekly)}${next ? `, ${next.text}` : ""}`}
      style={{ gap: 2 }}
    >
      <View style={s.row}>
        <View style={{ ...s.label, width: 120 }}>
          {account.short === null ? <AccountMark theme={theme} account={account} /> : null}
          <Text style={{ ...s.strong, flexShrink: 1 }} numberOfLines={1}>
            {name}
          </Text>
        </View>
        <View style={{ flex: 1 }}>
          <RowMeter theme={theme} account={account} weekly={weekly} now={now} />
        </View>
        <TonedText theme={theme} tone={account.tone} accent={account.accent}>
          {usedText(account, weekly)}
        </TonedText>
      </View>
      <View style={s.row}>
        <Text style={{ ...s.muted, flexShrink: 1 }} numberOfLines={1}>
          {account.label}
        </Text>
        {next ? <Text style={{ ...s.muted, flexShrink: 0 }}>{next.text}</Text> : null}
      </View>
    </View>
  );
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
      <UsagePopoverFrame
        {...props}
        store={store}
        open={{
          label: "Open Usage",
          onPress: () => {
            props.close();
            props.openScreen(OPEN_USAGE);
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
      </UsagePopoverFrame>
    );
  };
}

/** The sidebar footer item: see `usageFooterRows`. */
export function createUsageFooter(store: UsageStore): FunctionComponent<PluginSidebarItemProps> {
  const Popover = createUsagePopover(store);
  return function UsageFooter(item: PluginSidebarItemProps) {
    const { snapshot, error } = useLiveState(store);
    const rows = usageFooterRows(item, snapshot, error !== null, () => item.openPopover(Popover));
    return <FooterRows item={item} rows={rows} />;
  };
}
