import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import {
  type Bars,
  type Chart,
  type ChartId,
  type FilesystemView,
  type ProcessView,
  RANGES,
  type Range,
  type SystemView,
} from "../shared/system";
import type { SystemStore } from "./system-store";
import { Meter, SectionHeading, styles, toneColor } from "./ui";

export const CHART_ICONS: Record<ChartId, string> = {
  cpu: "Cpu",
  memory: "MemoryStick",
  load: "Gauge",
  "cpu-pressure": "Hourglass",
  "memory-pressure": "Hourglass",
  "io-pressure": "Hourglass",
  disk: "HardDrive",
  network: "Network",
};

/** Each bar's solid average, toned, under a faint uncoloured cap up to its peak; throughput in a neutral colour. */
function BarStrip({ bars, theme, height, gap }: { bars: Bars; theme: PluginTheme; height: number; gap: number }) {
  return (
    <View
      style={{
        height,
        flexDirection: "row",
        alignItems: "flex-end",
        gap,
        backgroundColor: theme.colors.surface2,
        borderRadius: 4,
        overflow: "hidden",
      }}
    >
      {bars.peak.map((peak, index) => {
        const average = bars.average[index] ?? null;
        // oxlint-disable-next-line react/no-array-index-key -- bars are positions in time, not items
        if (peak === null || average === null) return <View key={index} style={{ flex: 1 }} />;
        const color = bars.tones ? toneColor(theme, bars.tones[index] ?? "ok", theme.colors.accent) : theme.colors.foregroundMuted;
        return (
          // oxlint-disable-next-line react/no-array-index-key -- bars are positions in time, not items
          <View key={index} style={{ flex: 1, height: `${peak * 100}%`, minHeight: 1 }}>
            <View style={{ flex: 1, backgroundColor: theme.colors.foregroundMuted, opacity: 0.25 }} />
            <View style={{ height: `${peak > 0 ? (average / peak) * 100 : 0}%`, backgroundColor: color }} />
          </View>
        );
      })}
    </View>
  );
}

function ChartCard({ chart, range, theme, compact }: { chart: Chart; range: Range; theme: PluginTheme; compact: boolean }) {
  const s = styles(theme);
  return (
    <View style={{ ...s.card, flexGrow: 1, flexBasis: compact ? "100%" : "40%", gap: 6, padding: 12 }}>
      <View style={s.label}>
        <Icon name={CHART_ICONS[chart.id]} size={14} color={theme.colors.foregroundMuted} />
        <Text style={{ ...s.strong, flex: 1 }}>{chart.title}</Text>
        <Text style={{ color: toneColor(theme, chart.tone, theme.colors.foreground), fontSize: 15, fontWeight: "600" }}>{chart.value}</Text>
      </View>
      <Text style={s.muted} numberOfLines={1}>
        {chart.detail}
      </Text>
      <BarStrip bars={chart} theme={theme} height={64} gap={compact ? 0 : 1} />
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={s.caption}>{`−${range}`}</Text>
        <Text style={s.caption}>{`top ${chart.scale}`}</Text>
        <Text style={s.caption}>now</Text>
      </View>
    </View>
  );
}

export function FilesystemRow({ filesystem, theme, compact }: { filesystem: FilesystemView; theme: PluginTheme; compact: boolean }) {
  const s = styles(theme);
  return (
    <View style={{ width: compact ? "100%" : "48%", gap: 4 }}>
      <View style={s.row}>
        <Text style={{ ...s.text, flex: 1 }} numberOfLines={1} ellipsizeMode="middle">
          {filesystem.path}
        </Text>
        <Text style={{ ...s.strong, color: toneColor(theme, filesystem.tone, theme.colors.foreground) }}>{filesystem.value}</Text>
      </View>
      <Meter theme={theme} fraction={filesystem.fraction} tone={filesystem.tone} />
      <Text style={s.caption} numberOfLines={1}>
        {filesystem.detail}
      </Text>
    </View>
  );
}

const CPU_COLUMN = 52;
const MEMORY_COLUMN = 72;

/** CPU and memory in fixed columns, so they line up down the table; the command takes the rest. */
function ProcessRow({ row, theme }: { row: ProcessView; theme: PluginTheme }) {
  const s = styles(theme);
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <Text style={{ ...s.strong, width: CPU_COLUMN, textAlign: "right" }}>{row.cpu}</Text>
      <Text style={{ ...s.text, width: MEMORY_COLUMN, textAlign: "right" }}>{row.memory}</Text>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.text} numberOfLines={1}>
          {row.command}
        </Text>
        <Text style={s.caption} numberOfLines={1}>
          {row.detail}
        </Text>
      </View>
    </View>
  );
}

/** The range buttons: one per range, the picked one highlighted. */
export function RangePicker({
  store,
  picked,
  theme,
  compact,
}: {
  store: SystemStore;
  picked: Range;
  theme: PluginTheme;
  compact: boolean;
}) {
  const s = styles(theme);
  return (
    <View style={{ flexDirection: "row", gap: 4 }}>
      {RANGES.map((range) => {
        const selected = range === picked;
        return (
          <Pressable
            key={range}
            accessibilityRole="button"
            accessibilityLabel={`Show the last ${range}`}
            accessibilityState={{ selected }}
            onPress={() => store.setRange(range)}
            style={{
              paddingHorizontal: compact ? 10 : 8,
              paddingVertical: 3,
              // A finger needs a bigger target than a pointer.
              minHeight: compact ? 32 : undefined,
              justifyContent: "center",
              borderRadius: 6,
              backgroundColor: selected ? theme.colors.surface2 : "transparent",
            }}
          >
            <Text style={selected ? { ...s.muted, color: theme.colors.foreground } : s.muted}>{range}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function ProcessesSection({ processes, theme }: { processes: NonNullable<SystemView["processes"]>; theme: PluginTheme }) {
  const s = styles(theme);
  return (
    <View style={{ gap: 8 }}>
      <SectionHeading theme={theme} icon="ListOrdered">{`Top processes · ${processes.detail}`}</SectionHeading>
      {processes.rows.length > 0 ? (
        <View style={{ flexDirection: "row", gap: 12 }}>
          <Text style={{ ...s.caption, width: CPU_COLUMN, textAlign: "right" }}>CPU</Text>
          <Text style={{ ...s.caption, width: MEMORY_COLUMN, textAlign: "right" }}>Memory</Text>
          <Text style={{ ...s.caption, flex: 1 }}>Command</Text>
        </View>
      ) : null}
      {processes.rows.map((row) => (
        <ProcessRow key={row.pid} row={row} theme={theme} />
      ))}
    </View>
  );
}

function FilesystemsSection({ filesystems, theme, compact }: { filesystems: FilesystemView[]; theme: PluginTheme; compact: boolean }) {
  return (
    <View style={{ gap: 8 }}>
      <SectionHeading theme={theme} icon="HardDrive">
        Filesystems
      </SectionHeading>
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 12 }}>
        {filesystems.map((filesystem) => (
          <FilesystemRow key={filesystem.path} filesystem={filesystem} theme={theme} compact={compact} />
        ))}
      </View>
    </View>
  );
}

/** The view's charts, cores, top processes, and filesystems, each section only where the view has it. */
export function SystemSections({ view, range, theme, compact }: { view: SystemView; range: Range; theme: PluginTheme; compact: boolean }) {
  return (
    <>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {view.charts.map((chart) => (
          <ChartCard key={chart.id} chart={chart} range={range} theme={theme} compact={compact} />
        ))}
      </View>
      {view.cores ? (
        <View style={{ gap: 6 }}>
          <SectionHeading theme={theme} icon="Grid3x3">{`${view.cores.title} · ${view.cores.detail}`}</SectionHeading>
          <BarStrip bars={view.cores} theme={theme} height={32} gap={1} />
        </View>
      ) : null}
      {view.processes ? <ProcessesSection processes={view.processes} theme={theme} /> : null}
      {view.filesystems.length > 0 ? <FilesystemsSection filesystems={view.filesystems} theme={theme} compact={compact} /> : null}
    </>
  );
}
