import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useEffect } from "react";
import { Text, View } from "react-native";
import { ago } from "../shared/format";
import { SAMPLE_MS } from "../shared/system";
import { readFailure, useLiveState } from "./live-store";
import { RangePicker, SystemSections } from "./system-sections";
import { sampleGap, type SystemStore } from "./system-store";
import { Page, styles, useNow } from "./ui";

export const SYSTEM_SCREEN = "system";

/** This host's charts over the picked range; Paseo's host picker in the screen header switches hosts. */
export function createSystemPage(store: SystemStore) {
  return function SystemPage({ theme, layout }: PluginSurfaceProps) {
    useEffect(() => store.watch(layout.compact ? 60 : 120), [layout.compact]);
    const state = useLiveState(store);
    const view = state.snapshot;
    const s = styles(theme);
    const sampledAt = view?.sampledAt ?? null;
    // Samples render every few seconds; the clock renders when they stop.
    const gap = sampleGap(sampledAt, useNow(SAMPLE_MS));
    const problem = readFailure(state) ?? (gap === null ? null : `Last sample ${ago(gap)}`);
    return (
      <Page theme={theme} layout={layout} maxWidth={1100}>
        <View style={s.row}>
          <Text style={s.muted} numberOfLines={1}>
            {view ? `${view.host} · every ${SAMPLE_MS / 1000} s` : ""}
          </Text>
          <RangePicker store={store} picked={state.range} theme={theme} compact={layout.compact} />
        </View>
        {problem ? <Text style={s.problem}>{problem}</Text> : null}
        {view && sampledAt === null ? <Text style={s.muted}>Taking the first sample…</Text> : null}
        {view ? <SystemSections view={view} range={state.range} theme={theme} compact={layout.compact} /> : null}
      </Page>
    );
  };
}
