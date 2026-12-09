import { ago, DAY_MS, HOUR_MS, joinParts, MINUTE_MS } from "../../shared/format";
import type { Chart, FilesystemView, ProcessView, Range, SystemAlert, SystemView } from "../../shared/system";
import { worstTone } from "../../shared/tone";
import { activeWorkspaces, workspaceEntrySchema } from "../workspaces";
import { type AlertState, describeAlerts, FULL_LEVELS, filesystemUse } from "./alerts";
import { bucket, buildCharts, CPU_LEVELS, MEMORY_LEVELS } from "./charts";
import type { History, Row } from "./history";
import type { Filesystem } from "./mounts";
import type { TopProcess } from "./processes";
import type { Sample } from "./proc";
import { bytes, formatPercent, fraction, toneOf, twoFigures } from "./readings";

const RANGE_MS: Record<Range, number> = {
  "30m": 30 * MINUTE_MS,
  "1h": HOUR_MS,
  "6h": 6 * HOUR_MS,
  "24h": DAY_MS,
  "7d": 7 * DAY_MS,
};

/** Several refreshes missed: its statfs, or too many others', is stuck on a network mount. */
const FILESYSTEM_STALE_MS = MINUTE_MS;

/** Block heights, lowest first. */
const SPARK = "▁▂▃▄▅▆▇█";
const SPARK_MINUTES = 5;

/** A percentage's trend: one block per minute of the last five, by its average; minutes without samples, as after a restart, left out. */
function sparkline(rows: Row[], id: string, now: number): string {
  const span = SPARK_MINUTES * MINUTE_MS;
  return bucket(rows, id, { from: now - span, span, count: SPARK_MINUTES })
    .flatMap((bar) =>
      bar === null ? [] : [SPARK[Math.max(0, Math.min(SPARK.length - 1, Math.floor((bar.average / 100) * SPARK.length)))]],
    )
    .join("");
}

function describeFilesystem(filesystem: Filesystem, now: number): FilesystemView {
  const { path, type, at } = filesystem;
  const { usedPct, inodesPct, available, total } = filesystemUse(filesystem.stats);
  return {
    path,
    value: formatPercent(usedPct),
    fraction: fraction(usedPct, 100),
    detail: joinParts([
      `${bytes(available)} free of ${bytes(total)}`,
      type,
      inodesPct >= FULL_LEVELS[0] ? `inodes ${formatPercent(inodesPct)}` : null,
      now - at > FILESYSTEM_STALE_MS ? `last read ${ago(now - at)}` : null,
    ]),
    tone: worstTone([toneOf(usedPct, FULL_LEVELS), toneOf(inodesPct, FULL_LEVELS)]),
  };
}

/** The busiest processes as last measured. */
export interface ProcessesInput {
  /** What the CPU shares were measured over. */
  seconds: number;
  top: TopProcess[];
  /** `paseo.workspaces.list()` entries, as Paseo gave them. */
  workspaces: unknown;
  /** The daemon user's home: a workspace there contains nearly every process, so it names none. */
  home: string;
}

function describeProcesses(processes: ProcessesInput | "measuring"): NonNullable<SystemView["processes"]> {
  if (processes === "measuring") return { detail: "Measuring…", rows: [] };
  const { seconds, top, workspaces, home } = processes;
  // Deepest first, so a worktree inside its project's checkout claims its own processes.
  const directories = activeWorkspaces(workspaces, workspaceEntrySchema)
    .filter(({ directory }) => directory !== "" && directory !== home)
    .toSorted((first, second) => second.directory.length - first.directory.length);
  const rows = top.map(({ pid, name, cpu, memory, argv, cwd }): ProcessView => {
    const workspace = cwd === null ? undefined : directories.find(({ directory }) => cwd === directory || cwd.startsWith(`${directory}/`));
    // Some processes rewrite their arguments into one space-padded string: "/bin/k3s server      ".
    const words = argv
      .join(" ")
      .split(/\s+/)
      .filter((word) => word !== "");
    return {
      pid,
      cpu: formatPercent(cpu),
      memory: memory === null ? "" : bytes(memory),
      // Kernel threads have no arguments; ps brackets their names. Paths shrink to their last part.
      command:
        words.length === 0
          ? `[${name}]`
          : words
              .map((word, index) => (index === 0 || word.startsWith("/") ? word.slice(word.lastIndexOf("/") + 1) || word : word))
              .join(" ")
              .slice(0, 200),
      detail: joinParts([`pid ${pid}`, workspace ? `in workspace ${workspace.label}` : null]),
    };
  });
  return { detail: `CPU as % of one core, over the last ${Math.round(seconds)} s`, rows };
}

/**
 * The sidebar's readings: cpu over the last minute, then memory unless load is worse (pressure has
 * its own charts on the System screen, and the row fits two readings beside its label). A narrow row
 * drops the sparkline and shows the worst alert in place of the second reading.
 */
function describeHeadlines({
  latest,
  charts,
  recent,
  now,
  alerts,
}: {
  latest: Sample;
  charts: Chart[];
  recent: Row[];
  now: number;
  alerts: SystemAlert[];
}): Pick<SystemView, "headline" | "compactHeadline" | "summary"> {
  const cpuMinute = bucket(recent, "cpu", { from: now - MINUTE_MS, span: MINUTE_MS, count: 1 })[0]?.average ?? latest.cpu.busy;
  const cpu = { text: `cpu ${formatPercent(cpuMinute)}`, tone: toneOf(cpuMinute, CPU_LEVELS) };
  const memory = { text: `mem ${formatPercent(latest.memory.usedPct)}`, tone: toneOf(latest.memory.usedPct, MEMORY_LEVELS) };
  const load = { text: `load ${twoFigures(latest.load.one)}`, tone: charts.find(({ id }) => id === "load")?.tone ?? "ok" };
  const second = worstTone([memory.tone, load.tone]) === memory.tone ? memory : load;
  const [worst] = alerts;
  return {
    headline: [
      { ...cpu, text: ["cpu", sparkline(recent, "cpu", now), formatPercent(cpuMinute)].filter((part) => part !== "").join(" ") },
      second,
    ],
    compactHeadline: [
      { ...cpu, kind: null },
      worst ? { text: worst.short, tone: worst.tone, kind: worst.kind } : { ...second, kind: null },
    ],
    summary: `${cpu.text} over the last minute, ${second.text}`,
  };
}

export interface SystemInput {
  host: string;
  /** The latest sample; null before the second read. */
  latest: Sample | null;
  history: Pick<History, "rows">;
  filesystems: Filesystem[];
  /** Null where there is no /proc to read them from. */
  processes: ProcessesInput | "measuring" | null;
  request: { range: Range; bars: number } | null;
  now: number;
  error: string | null;
  /** What is alerting, as `nextAlerts` last left it. */
  alerts: AlertState;
}

/** The latest sample worded for display, with bars over the requested range. */
export function buildSystemView({ host, latest, history, filesystems, processes, request, now, error, alerts }: SystemInput): SystemView {
  const measured = filesystems.filter(({ stats }) => stats.blocks > 0);
  const alertViews = describeAlerts(alerts, { latest, filesystems: measured });
  const filesystemViews = measured
    .map((filesystem) => describeFilesystem(filesystem, now))
    .toSorted((first, second) => first.path.localeCompare(second.path));
  const processesView = request === null || processes === null ? null : describeProcesses(processes);
  if (!latest) {
    return {
      host,
      sampledAt: null,
      headline: null,
      compactHeadline: null,
      summary: null,
      alerts: alertViews,
      charts: [],
      cores: null,
      filesystems: filesystemViews,
      processes: processesView,
      error,
    };
  }
  const span = request ? RANGE_MS[request.range] : 0;
  const rows = request ? history.rows(now - span, now) : [];
  const charts = buildCharts(latest, rows, request && { from: now - span, span, count: request.bars });
  const recent = history.rows(now - SPARK_MINUTES * MINUTE_MS, now);
  const [cpuWarning] = CPU_LEVELS;
  const coreShares = latest.cores.map((busy) => fraction(busy, 100));
  return {
    host,
    sampledAt: latest.at,
    ...describeHeadlines({ latest, charts, recent, now, alerts: alertViews }),
    alerts: alertViews,
    charts,
    cores: request
      ? {
          title: `${latest.cores.length} cores`,
          detail: `busiest ${formatPercent(Math.max(0, ...latest.cores))} · ${latest.cores.filter((busy) => busy >= cpuWarning).length} at ${cpuWarning}% or more`,
          average: coreShares,
          peak: coreShares,
          tones: latest.cores.map((busy) => toneOf(busy, CPU_LEVELS)),
        }
      : null,
    filesystems: filesystemViews,
    processes: processesView,
    error,
  };
}
