import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginPopoverProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import type { ComponentType } from "react";
import { Text, View } from "react-native";
import { type AccountView, type Chip, type Summary, UNREADABLE, type UsageView } from "../shared/usage";
import { AccountMark } from "./account-mark";
import { brandOf } from "./brands";
import { FitValues, FooterText, type FooterRowSpec, FooterWarning, PeekButton } from "./footer";
import { styles, type Themed, TonedText } from "./ui";
import { useResetWording } from "./usage-card";
import { nextStep, RowMeter, usedText } from "./usage-row";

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

const TONE_RANK: Record<Chip["tone"], number> = { danger: 1, warning: 2, ok: 3 };

/** Which chips stay when not all fit: quota to use first, then full, then running out early, then the rest. */
function chipRank({ accent, tone }: Chip): number {
  if (accent) return 0;
  return TONE_RANK[tone];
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

interface FooterInput {
  theme: PluginTheme;
  item: PluginSidebarItemProps;
  snapshot: UsageView | null;
  failed: boolean;
  Popover: ComponentType<PluginPopoverProps>;
  open: { screenId: string };
}

/**
 * The footer's rows: Usage, with each single-login vendor's state (one statement on phones), then on
 * wide layouts a row per vendor with several logins. The values open the popover; a row the screen.
 */
export function usageFooterRows({ theme, item, snapshot, failed, Popover, open }: FooterInput): FooterRowSpec[] {
  const peek = () => item.openPopover(Popover);
  const usage: FooterRowSpec = { id: "usage", icon: "Gauge", label: "Usage", open, trailing: null };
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
      open,
      trailing: (budget: number) => (
        <PeekButton detail={group.detail} onPress={peek}>
          <Chips theme={theme} chips={group.chips} note={group.note} logo={false} budget={budget} warning={false} />
        </PeekButton>
      ),
    })),
  ];
}

/** A login in the popover: its name, bar, and state; under them its login and what happens next. */
export function PeekLogin({ theme, account, name }: Themed & { account: AccountView; name: string }) {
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
