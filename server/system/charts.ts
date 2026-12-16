import { joinParts } from "../../shared/format";
import type { Chart, ChartId } from "../../shared/system";
import type { Point, Row } from "./history";
import type { Sample } from "./proc";
import { bytes, formatPercent, fraction, type Levels, toneOf, twoFigures } from "./readings";

interface ChartSpec {
  id: ChartId;
  title: string;
  /** The charted reading; null hides the chart. */
  reading: (sample: Sample) => number | null;
  format: (value: number) => string;
  detail: (sample: Sample) => string;
  /** The chart's top, given the highest peak shown. */
  top: (peak: number, sample: Sample) => number;
  /** Null when no level is bad. */
  levels: (sample: Sample) => Levels | null;
}

export const CPU_LEVELS: Levels = [80, 95];
export const MEMORY_LEVELS: Levels = [80, 90];
export const PRESSURE_LEVELS: Levels = [10, 40];

const CHARTS: ChartSpec[] = [
  {
    id: "cpu",
    title: "CPU",
    reading: (sample) => sample.cpu.busy,
    format: formatPercent,
    detail: ({ cpu }) =>
      joinParts([
        `user ${formatPercent(cpu.user)}`,
        `system ${formatPercent(cpu.system)}`,
        `iowait ${formatPercent(cpu.iowait)}`,
        cpu.steal >= 1 ? `steal ${formatPercent(cpu.steal)}` : null,
      ]),
    top: () => 100,
    levels: () => CPU_LEVELS,
  },
  {
    id: "memory",
    title: "Memory",
    reading: (sample) => sample.memory.usedPct,
    format: formatPercent,
    detail: ({ memory }) =>
      `${bytes(memory.used)} of ${bytes(memory.total)} · ${memory.swapPct === null ? "no swap" : `swap ${formatPercent(memory.swapPct)}`}`,
    top: () => 100,
    levels: () => MEMORY_LEVELS,
  },
  {
    id: "load",
    title: "Load",
    reading: (sample) => sample.load.one,
    format: twoFigures,
    detail: ({ load }) =>
      joinParts([
        `5m ${twoFigures(load.five)}`,
        `15m ${twoFigures(load.fifteen)}`,
        `${load.cores} cores`,
        load.running === null ? null : `${load.running} running`,
        (load.blocked ?? 0) > 0 ? `${load.blocked} blocked` : null,
      ]),
    top: (peak, { load }) => Math.max(peak, load.cores),
    // Linux counts tasks waiting on disk too, so a busy disk alone can carry it past the core count.
    levels: ({ load }) => [load.cores * 2, load.cores * 4],
  },
  {
    id: "cpu-pressure",
    title: "CPU wait",
    reading: (sample) => sample.pressure?.cpu ?? null,
    format: formatPercent,
    detail: () => "programs waiting for a free CPU",
    top: () => 100,
    levels: () => PRESSURE_LEVELS,
  },
  {
    id: "memory-pressure",
    title: "Memory wait",
    reading: (sample) => sample.pressure?.memory ?? null,
    format: formatPercent,
    detail: ({ pressure }) => `programs waiting for memory · fully stalled ${formatPercent(pressure?.memoryFull ?? 0)}`,
    top: () => 100,
    levels: () => PRESSURE_LEVELS,
  },
  {
    id: "io-pressure",
    title: "Disk wait",
    reading: (sample) => sample.pressure?.io ?? null,
    format: formatPercent,
    detail: ({ pressure }) => `programs waiting for storage · fully stalled ${formatPercent(pressure?.ioFull ?? 0)}`,
    top: () => 100,
    levels: () => PRESSURE_LEVELS,
  },
  {
    id: "disk",
    title: "Disk",
    reading: ({ disk }) => disk && disk.read + disk.written,
    format: (value) => `${bytes(value)}/s`,
    detail: ({ disk }) => `read ${bytes(disk?.read ?? 0)}/s · write ${bytes(disk?.written ?? 0)}/s`,
    // A floor keeps an idle disk's few KiB/s from filling the chart.
    top: (peak) => Math.max(peak, 1024 * 1024),
    levels: () => null,
  },
  {
    id: "network",
    title: "Network",
    reading: ({ network }) => network && network.received + network.sent,
    format: (value) => `${bytes(value)}/s`,
    detail: ({ network }) => `in ${bytes(network?.received ?? 0)}/s · out ${bytes(network?.sent ?? 0)}/s`,
    top: (peak) => Math.max(peak, 128 * 1024),
    levels: () => null,
  },
];

/** What history keeps of a sample. */
export function pointOf(sample: Sample): Point {
  return Object.fromEntries(CHARTS.map(({ id, reading }) => [id, reading(sample)]));
}

/** Where bars fall: `count` of them over the `span` milliseconds from `from`. */
interface Window {
  from: number;
  span: number;
  count: number;
}

/** Each bar's average and peak of `id`, in the reading's own units. */
export function bucket(rows: Row[], id: string, { from, span, count }: Window) {
  const sums = Array.from({ length: count }, () => ({ sum: 0, count: 0, peak: Number.NEGATIVE_INFINITY }));
  for (const row of rows) {
    const value = row.values[id];
    const index = Math.min(count - 1, Math.floor(((row.at - from) / span) * count));
    const bar = sums[index];
    if (!value || !bar) continue;
    bar.sum += value[0];
    bar.count += 1;
    bar.peak = Math.max(bar.peak, value[1]);
  }
  return sums.map((bar) => (bar.count === 0 ? null : { average: bar.sum / bar.count, peak: bar.peak }));
}

/** Each chart the latest sample has a reading for, with bars over `window`, or none without one. */
export function buildCharts(latest: Sample, rows: Row[], window: Window | null): Chart[] {
  return CHARTS.flatMap((spec) => {
    const value = spec.reading(latest);
    if (value === null) return [];
    const bars = window ? bucket(rows, spec.id, window) : [];
    const top = spec.top(Math.max(value, ...bars.map((bar) => bar?.peak ?? 0)), latest);
    const levels = spec.levels(latest);
    return [
      {
        id: spec.id,
        title: spec.title,
        value: spec.format(value),
        detail: spec.detail(latest),
        tone: toneOf(value, levels),
        scale: spec.format(top),
        average: bars.map((bar) => bar && fraction(bar.average, top)),
        peak: bars.map((bar) => bar && fraction(bar.peak, top)),
        tones: levels && bars.map((bar) => (bar ? toneOf(bar.average, levels) : "ok")),
      },
    ];
  });
}
