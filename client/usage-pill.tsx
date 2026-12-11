import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginComposerPillItemProps, PluginComposerPillPopoverProps, PluginIconProps } from "@getpaseo/plugin/client";
import { ComposerPill, Icon } from "@getpaseo/plugin/client/ui";
import { type ComponentType, type FunctionComponent, useMemo } from "react";
import { Text, View } from "react-native";
import { joinParts, usd } from "../shared/format";
import type { Tone } from "../shared/tone";
import { AccountMark } from "./account-mark";
import { useLiveState } from "./live-store";
import { emphasis, styles, TonedText } from "./ui";
import { UsagePopoverFrame } from "./usage";
import { AccountCard, ProfilesLine } from "./usage-card";
import type { UsageStore } from "./usage-store";

/** Needle positions: the share used rounds to the nearest of these steps, so each pill re-renders only on a visible move. */
const STEP_PCT = 5;

/**
 * Lucide's Gauge with its needle at `step`: the dial's left end at 0%, its right end at 100%.
 * The dial is Lucide's own, a 240° arc about (12, 14), so the icon sits with Paseo's other icons.
 */
function gaugeSvg(step: number): string {
  const angle = ((210 - 2.4 * step) * Math.PI) / 180;
  const x = (12 + 6 * Math.cos(angle)).toFixed(2);
  const y = (14 - 6 * Math.sin(angle)).toFixed(2);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 14L${x} ${y}"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>`;
}

/** A gauge whose needle is at `step`, colored by tone, or accent for quota to use first; Lucide's own Gauge without a step to show. */
function gauge(theme: PluginTheme, tone: Tone, accent: boolean, step: number | null): ComponentType<PluginIconProps> {
  const svg = step === null ? null : { svg: gaugeSvg(step) };
  return function UsageGauge({ size, color }: PluginIconProps) {
    const tinted = emphasis(theme, tone, accent, color).color;
    return svg ? <Icon icon={svg} size={size} color={tinted} /> : <Icon name="Gauge" size={size} color={tinted} />;
  };
}

function tokenCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  return value >= 1_000 ? `${Math.round(value / 1_000)}k` : String(value);
}

/** The pill's popover: the account this session draws from, its running totals, and where it could move. */
function createAgentPopover(store: UsageStore) {
  return function AgentUsagePopover(props: PluginComposerPillPopoverProps) {
    const { snapshot, agents } = useLiveState(store);
    if (!snapshot) return null;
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
      <UsagePopoverFrame {...props} store={store} open={null}>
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
      </UsagePopoverFrame>
    );
  };
}

/** The pill on each agent's composer whose account is known, showing it; nothing for any other agent. */
export function createUsagePill(store: UsageStore): FunctionComponent<PluginComposerPillItemProps> {
  const AgentUsagePopover = createAgentPopover(store);
  return function UsagePill(props) {
    const { agentId, theme } = props;
    const { snapshot } = useLiveState(store);
    const pill = snapshot?.pills[agentId];
    const account = snapshot?.accounts.find((candidate) => candidate.id === pill?.accountId);
    const tone = pill?.tone ?? "ok";
    const accent = pill?.accent ?? false;
    const usedPct = account?.usedPct ?? null;
    const step = usedPct === null ? null : Math.min(100, Math.max(0, Math.round(usedPct / STEP_PCT) * STEP_PCT));
    // Keyed by what the icon shows, so an update that moves nothing visible keeps its identity.
    const icon = useMemo(() => gauge(theme, tone, accent, step), [theme, tone, accent, step]);
    if (!pill || !account) return null;
    return <ComposerPill icon={icon} label={pill.text} title={account.title} onPress={() => props.openPopover(AgentUsagePopover)} />;
  };
}
