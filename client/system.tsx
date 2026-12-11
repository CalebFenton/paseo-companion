import type { PluginPopoverProps, PluginSidebarItemProps, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type FunctionComponent, type ReactNode, useEffect } from "react";
import { Text, View } from "react-native";
import { ago, countdown } from "../shared/format";
import type { Tone } from "../shared/tone";
import { type AlertKind, type ChartId, SAMPLE_MS, type SystemView } from "../shared/system";
import { FitValues, FooterRows, type FooterRowSpec, FooterText, footerEmphasis, PeekButton } from "./footer";
import { type LiveState, readFailure, useLiveState } from "./live-store";
import { CHART_ICONS, FilesystemRow, RangePicker, SystemSections } from "./system-sections";
import type { SystemStore } from "./system-store";
import { emphasis, Page, PopoverFrame, styles, useNow } from "./ui";

export const SYSTEM_SCREEN = "system";

/** A sample older than this means the daemon side stopped sampling. */
const STALE_MS = 5 * SAMPLE_MS;

/** "Last sample 2 min ago" once samples stop coming; null while they come. */
function staleness(sampledAt: number | null, now: number): string | null {
  return sampledAt !== null && now - sampledAt > STALE_MS ? `Last sample ${ago(now - sampledAt)}` : null;
}

/** This host's charts over the picked range; Paseo's host picker in the screen header switches hosts. */
export function createSystemPage(store: SystemStore) {
  return function SystemPage({ theme, layout }: PluginSurfaceProps) {
    useEffect(() => store.watch(layout.compact ? 60 : 120), [layout.compact]);
    const state = useLiveState(store);
    const view = state.snapshot;
    const s = styles(theme);
    const sampledAt = view?.sampledAt ?? null;
    // Samples render every few seconds; the clock renders when they stop.
    const now = useNow(SAMPLE_MS);
    const problem = readFailure(state) ?? staleness(sampledAt, now);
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

const ALERT_ICONS: Record<AlertKind, string> = {
  filesystem: CHART_ICONS.disk,
  "memory-pressure": CHART_ICONS["memory-pressure"],
  "io-pressure": CHART_ICONS["io-pressure"],
};

/** The readings the popover lists as numbers. */
const POPOVER_CHARTS: ReadonlySet<ChartId> = new Set(["cpu", "memory", "load"]);

/** Paseo places a popover from its measured size, so the body needs a definite width; compact layouts are full-width sheets. */

const OPEN_SYSTEM = { screenId: SYSTEM_SCREEN };

/** "no sample for 3m" once samples stop coming; null while they come. */
function footerStaleness(sampledAt: number | null, now: number): string | null {
  return sampledAt !== null && now - sampledAt > STALE_MS ? `no sample for ${countdown(now - sampledAt, { largest: true })}` : null;
}

/** Everything the row's values say, for screen readers. */
function describeValues(view: SystemView, failure: string | null): string {
  return [view.summary, ...view.alerts.map(({ detail }) => detail), failure === null ? null : `Read failing: ${failure}`]
    .filter((part) => part !== null)
    .join(" · ");
}

/** A reading that is fine reads green, as the row always has, so the host's health shows at a glance. */
function readingColor(theme: PluginSurfaceProps["theme"], tone: Tone) {
  return tone === "ok" ? { color: theme.colors.statusSuccess } : {};
}

/** The cpu reading with its sparkline, then memory or load, each as a value the row fits. */
function readingValues(view: SystemView, theme: PluginSurfaceProps["theme"]) {
  const fine = (tone: Tone) => readingColor(theme, tone);
  const readings = view.headline?.map((reading) => ({ ...reading, kind: null as AlertKind | null }));
  return (readings ?? []).map(({ text, tone, kind }, index) => ({
    key: `reading-${index}`,
    node: (
      // Pulled back by half the gap between values, so the "·" sits midway between the readings.
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginLeft: index > 0 ? -4 : 0 }}>
        {index > 0 ? <FooterText theme={theme}>·</FooterText> : null}
        {kind === null ? null : <Icon name={ALERT_ICONS[kind]} size={12} color={fine(tone).color ?? footerEmphasis(theme, tone).color} />}
        <FooterText theme={theme} tone={tone} {...fine(tone)}>
          {text}
        </FooterText>
      </View>
    ),
  }));
}

interface TrailingInput {
  item: PluginSidebarItemProps;
  state: LiveState<SystemView>;
  now: number;
  peek: () => void;
}

/** The System row's values: the readings, ⚠ for a read failure; a warning alone once samples stop; nothing while loading. */
function systemTrailing({ item, state, now, peek }: TrailingInput): FooterRowSpec["trailing"] {
  const { theme } = item;
  const view = state.snapshot;
  const failure = readFailure(state);
  const readings = view && (item.layout.compact ? view.compactHeadline : view.headline);
  if (!view || !readings) {
    return failure === null
      ? null
      : () => (
          <FooterText theme={theme} tone="danger">
            ⚠ unavailable
          </FooterText>
        );
  }
  const stale = footerStaleness(view.sampledAt, now);
  if (stale !== null) {
    return () => (
      <PeekButton detail={stale} onPress={peek}>
        <FooterText theme={theme} tone="warning">{`⚠ ${stale}`}</FooterText>
      </PeekButton>
    );
  }
  if (item.layout.compact) {
    // One line of text, as the other rows show on phones: "cpu 43% · /srv 94%".
    return () => (
      <PeekButton detail={describeValues(view, failure)} onPress={peek}>
        <Text numberOfLines={1}>
          {(view.compactHeadline ?? []).map(({ text, tone }, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- each position is one reading, whose text changes every sample
            <FooterText key={index} theme={theme} tone={tone} {...readingColor(theme, tone)}>
              {index > 0 ? ` · ${text}` : text}
            </FooterText>
          ))}
          {failure === null ? null : (
            <FooterText theme={theme} tone="warning">
              {" ⚠"}
            </FooterText>
          )}
        </Text>
      </PeekButton>
    );
  }
  return (budget) => (
    <PeekButton detail={describeValues(view, failure)} onPress={peek}>
      <FitValues theme={theme} budget={budget} values={readingValues(view, theme)} warning={failure !== null} />
    </PeekButton>
  );
}

/** The alert row: the worst alert's reading beside its label, then the others by their short form, as many as fit. */
function alertRow(view: SystemView, item: PluginSidebarItemProps, peek: () => void): FooterRowSpec | null {
  const [worst] = view.alerts;
  if (!worst || item.layout.compact) return null;
  const { theme } = item;
  const values = view.alerts.map(({ id, text, short, tone }) => ({
    key: id,
    node: (
      <FooterText theme={theme} tone={tone}>
        {id === worst.id ? text : short}
      </FooterText>
    ),
  }));
  return {
    id: "alert",
    icon: ALERT_ICONS[worst.kind],
    label: worst.label,
    open: OPEN_SYSTEM,
    trailing: (budget) => (
      <PeekButton detail={view.alerts.map(({ detail }) => detail).join(" ")} onPress={peek}>
        <FitValues theme={theme} budget={budget} values={values} />
      </PeekButton>
    ),
  };
}

/** A section of the popover: a caption, then its lines. */
function PopoverSection({ theme, title, children }: { theme: PluginSurfaceProps["theme"]; title: string; children: ReactNode }) {
  const s = styles(theme);
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.caption}>{title}</Text>
      {children}
    </View>
  );
}

/** The latest sample's alerts, filesystems, and cpu, memory, and load, then read failures and a way to the screen. */
function PopoverSections({ view, failure, theme }: { view: SystemView; failure: string | null; theme: PluginSurfaceProps["theme"] }) {
  const s = styles(theme);
  const readings = view.charts.filter(({ id }) => POPOVER_CHARTS.has(id));
  return (
    <>
      {view.alerts.map(({ id, detail, tone }) => (
        <Text key={id} style={{ ...s.text, ...emphasis(theme, tone, false, theme.colors.foreground) }}>
          {detail}
        </Text>
      ))}
      {view.filesystems.length > 0 ? (
        <PopoverSection theme={theme} title="Filesystems">
          {view.filesystems.map((filesystem) => (
            <FilesystemRow key={filesystem.path} filesystem={filesystem} theme={theme} compact />
          ))}
        </PopoverSection>
      ) : null}
      {readings.map(({ id, title, value, detail, tone }) => (
        <View key={id} style={{ gap: 2 }}>
          <View style={s.row}>
            <Text style={s.text}>{title}</Text>
            <Text style={{ ...s.strong, ...emphasis(theme, tone, false, theme.colors.foreground) }}>{value}</Text>
          </View>
          <Text style={s.caption} numberOfLines={1}>
            {detail}
          </Text>
        </View>
      ))}
      {failure === null ? null : <Text style={s.problem}>{failure}</Text>}
    </>
  );
}

/** The footer's popover, a sheet on phones: the host and sample period, then `PopoverSections`. */
function createSystemPopover(store: SystemStore) {
  return function SystemPopover(props: PluginPopoverProps) {
    const { theme, layout, host } = props;
    const state = useLiveState(store);
    const now = useNow(SAMPLE_MS);
    const view = state.snapshot;
    const s = styles(theme);
    const stale = view ? footerStaleness(view.sampledAt, now) : null;
    return (
      <PopoverFrame
        theme={theme}
        layout={layout}
        header={
          <>
            <Text style={s.strong} numberOfLines={1}>{`${host.label} · every ${SAMPLE_MS / 1000} s`}</Text>
            {stale === null ? null : <Text style={s.problem}>{`⚠ ${stale}`}</Text>}
          </>
        }
        open={{
          label: "Open System",
          onPress: () => {
            props.close();
            props.openScreen(OPEN_SYSTEM);
          },
        }}
      >
        {view ? <PopoverSections view={view} failure={readFailure(state)} theme={theme} /> : null}
      </PopoverFrame>
    );
  };
}

/**
 * The sidebar footer item: the System row with cpu and the second reading, and on wide layouts an
 * alert row while one is up; on compact layouts the worst alert takes the second reading's place.
 */
export function createSystemFooter(store: SystemStore): FunctionComponent<PluginSidebarItemProps> {
  const Popover = createSystemPopover(store);
  return function SystemFooter(item: PluginSidebarItemProps) {
    const state = useLiveState(store);
    // Samples render every few seconds; the clock renders when they stop.
    const now = useNow(SAMPLE_MS);
    const peek = () => item.openPopover(Popover);
    const system: FooterRowSpec = {
      id: "system",
      icon: "Activity",
      label: "System",
      open: OPEN_SYSTEM,
      trailing: systemTrailing({ item, state, now, peek }),
    };
    const alert = state.snapshot ? alertRow(state.snapshot, item, peek) : null;
    return <FooterRows item={item} rows={alert ? [system, alert] : [system]} />;
  };
}
