import { jiffies, parseStat } from "./proc";

/** /proc/stat and each process's /proc/[pid]/stat by pid, read together. */
export interface ProcessFiles {
  stat: string;
  processes: Record<string, string>;
}

/** CPU time at one moment, in jiffies. */
export interface ProcessCounters {
  at: number;
  /** All cores' time, busy or idle. */
  host: number;
  cores: number;
  /** By pid and start time, so a reused pid is not taken for the process that had it before. */
  processes: Record<string, { pid: number; name: string; ticks: number }>;
}

export function parseProcesses(files: ProcessFiles, at: number): ProcessCounters {
  const { cpu, cores } = parseStat(files.stat);
  const processes: ProcessCounters["processes"] = {};
  for (const [pid, text] of Object.entries(files.processes)) {
    // pid (comm) state …: comm may hold spaces and parentheses itself.
    const close = text.lastIndexOf(")");
    const open = text.indexOf("(");
    if (open < 0 || close < open) continue;
    // From field 3, state, on: utime and stime are fields 14 and 15, starttime field 22.
    const fields = text.slice(close + 2).split(" ");
    const startTime = fields[19];
    const ticks = Number(fields[11]) + Number(fields[12]);
    if (fields.length < 20 || !startTime || !Number.isFinite(ticks)) continue;
    processes[`${pid} ${startTime}`] = {
      pid: Number(pid),
      name: text.slice(open + 1, close),
      ticks,
    };
  }
  return { at, host: jiffies(cpu), cores: cores.length, processes };
}

export interface BusyProcess {
  pid: number;
  /** comm: "node", "kworker/3:1". */
  name: string;
  /** Percent of one core over the interval: 250 is two and a half cores. */
  cpu: number;
}

/** The `count` processes that used the most CPU between two reads. */
export function busiestProcesses(before: ProcessCounters, after: ProcessCounters, count: number): BusyProcess[] {
  // The host's jiffies stand in for the clock, so neither the tick rate nor the read's own delay matters.
  const coreJiffies = (after.host - before.host) / after.cores;
  if (coreJiffies <= 0) return [];
  const busy: BusyProcess[] = [];
  for (const [key, { pid, name, ticks }] of Object.entries(after.processes)) {
    // One the previous read did not see started since: all its time falls in the interval.
    const used = ticks - (before.processes[key]?.ticks ?? 0);
    if (used > 0) busy.push({ pid, name, cpu: (used / coreJiffies) * 100 });
  }
  return busy.toSorted((first, second) => second.cpu - first.cpu).slice(0, count);
}

/** One process's /proc/[pid]/status and cmdline, and where its cwd link points; null where unreadable, as another user's cwd is. */
export interface ProcessDetailFiles {
  status: string | null;
  cmdline: string | null;
  cwd: string | null;
}

export interface TopProcess extends BusyProcess {
  /** Resident bytes; null for kernel threads. */
  memory: number | null;
  /** Empty for kernel threads. */
  argv: string[];
  cwd: string | null;
}

export function topProcess(busy: BusyProcess, { status, cmdline, cwd }: ProcessDetailFiles): TopProcess {
  const rss = status && /^VmRSS:\s+(\d+) kB/m.exec(status)?.[1];
  return {
    ...busy,
    memory: rss ? Number(rss) * 1024 : null,
    argv: cmdline ? cmdline.split("\0").filter((arg) => arg !== "") : [],
    cwd,
  };
}
