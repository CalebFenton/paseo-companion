import type { PluginButtonIconProps, PluginButtonRegistration, PluginClientContext } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ComponentType } from "react";
import type { Tone } from "../shared/tone";
import { emphasis } from "./ui";
import { createAgentPopover } from "./usage";
import type { UsageStore } from "./usage-store";

type PillIcon = ComponentType<PluginButtonIconProps>;

/** Needle positions: the share used rounds to the nearest of these steps, so each pill re-renders only on a visible move. */
const STEP_PCT = 5;

function gaugeStep(usedPct: number): number {
  return Math.min(100, Math.max(0, Math.round(usedPct / STEP_PCT) * STEP_PCT));
}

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

/** By tone, accent, and needle step, so an update that moves none of them reuses its component. */
const gauges = new Map<string, PillIcon>();

/** A gauge whose needle shows `usedPct`, colored by tone, or accent for quota to use first; Lucide's own Gauge without a share used to show. */
function gauge(tone: Tone, accent: boolean, usedPct: number | null): PillIcon {
  const step = usedPct === null ? null : gaugeStep(usedPct);
  const key = `${tone}|${accent}|${step}`;
  let icon = gauges.get(key);
  if (!icon) {
    const svg = step === null ? null : { svg: gaugeSvg(step) };
    icon = function UsageGauge({ size, color, theme }: PluginButtonIconProps) {
      const tinted = emphasis(theme, tone, accent, color).color;
      return svg ? <Icon icon={svg} size={size} color={tinted} /> : <Icon name="Gauge" size={size} color={tinted} />;
    };
    gauges.set(key, icon);
  }
  return icon;
}

interface Pill {
  workspaceId: string;
  /** Title, icon, and label last published, to skip no-op updates. */
  shown: { title: string; icon: PillIcon; label: string };
  registration: PluginButtonRegistration;
}

function sameButton(a: Pill["shown"], b: Pill["shown"]): boolean {
  return a.title === b.title && a.icon === b.icon && a.label === b.label;
}

/** Keeps one pill on every agent's composer whose account is known, showing it. */
export function syncComposerPills(client: PluginClientContext, store: UsageStore): () => void {
  const AgentUsagePopover = createAgentPopover(store);
  const pills = new Map<string, Pill>();

  const reconcile = () => {
    const { snapshot, agents } = store.getState();
    for (const [agentId, agent] of agents) {
      const view = snapshot?.pills[agentId];
      const account = snapshot?.accounts.find((candidate) => candidate.id === view?.accountId);
      let pill = pills.get(agentId);
      if (pill && (!view || !account || pill.workspaceId !== agent.workspaceId)) {
        pill.registration.remove();
        pills.delete(agentId);
        pill = undefined;
      }
      if (!view || !account) continue;
      const button = { title: account.title, icon: gauge(view.tone, view.accent, account.usedPct), label: view.text };
      if (pill) {
        if (!sameButton(pill.shown, button)) {
          pill.registration.update(button);
          pill.shown = button;
        }
        continue;
      }
      pills.set(agentId, {
        workspaceId: agent.workspaceId,
        shown: button,
        registration: client.addComposerPill({
          id: "usage",
          workspaceId: agent.workspaceId,
          agentId,
          button: { ...button, behavior: { kind: "popover", Content: AgentUsagePopover } },
        }),
      });
    }
    for (const [agentId, pill] of pills) {
      if (agents.has(agentId)) continue;
      pill.registration.remove();
      pills.delete(agentId);
    }
  };

  reconcile();
  const unsubscribe = store.subscribe(reconcile);
  return () => {
    unsubscribe();
    for (const pill of pills.values()) pill.registration.remove();
    pills.clear();
  };
}
