import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginComposerPillItemProps, PluginIconProps } from "@getpaseo/plugin/client";
import { ComposerPill, Icon } from "@getpaseo/plugin/client/ui";
import { type ComponentType, type FunctionComponent, useMemo } from "react";
import type { Tone } from "../shared/tone";
import { useLiveState } from "./live-store";
import { emphasis } from "./ui";
import { createAgentPopover } from "./usage";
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
