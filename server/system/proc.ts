/** Text of the /proc files one read takes; `pressure` is null on kernels without PSI. */
export interface ProcFiles {
  stat: string;
  meminfo: string;
  loadavg: string;
  diskstats: string;
  netDev: string;
  pressure: { cpu: string; memory: string; io: string } | null;
}

/** Jiffies since boot. */
export interface CpuTimes {
  user: number;
  system: number;
  iowait: number;
  steal: number;
  idle: number;
}

/** Cumulative counters at one moment; rates come from two of them. */
export interface Counters {
  /** Epoch milliseconds. */
  at: number;
  cpu: CpuTimes;
  cores: CpuTimes[];
  /** Bytes. */
  memory: { total: number; available: number; swapTotal: number; swapFree: number };
  load: { one: number; five: number; fifteen: number; running: number | null; blocked: number | null };
  /** Microseconds stalled since boot. */
  pressure: { cpu: number; memory: number; memoryFull: number; io: number; ioFull: number } | null;
  /** The kernel's own averages over the last 60 s, in percent; null where `pressure` is. */
  stallMinute: { memory: number; memoryFull: number; io: number; ioFull: number } | null;
  /** Bytes moved since boot, by device or interface; null where the platform has no such file. */
  disks: Record<string, { read: number; written: number }> | null;
  interfaces: Record<string, { received: number; sent: number }> | null;
}

/** Rates over the interval between two reads. */
export interface Sample {
  at: number;
  /** Percent of all cores. */
  cpu: { busy: number; user: number; system: number; iowait: number; steal: number };
  /** Percent busy, per core. */
  cores: number[];
  memory: { usedPct: number; used: number; total: number; swapPct: number | null };
  load: Counters["load"] & { cores: number };
  /** Percent of the interval some (or, `…Full`, all) runnable tasks stalled on the resource. */
  pressure: Counters["pressure"];
  stallMinute: Counters["stallMinute"];
  /** Bytes per second. */
  disk: { read: number; written: number } | null;
  network: { received: number; sent: number } | null;
}

/** Whole disks: partitions, device mapper, and loop devices would count the same bytes again. */
const WHOLE_DISK = /^(sd[a-z]+|vd[a-z]+|xvd[a-z]+|hd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/;
/** Loopback, and bridges and veths, which carry container traffic the host interface carries too. */
const VIRTUAL_INTERFACE = /^(lo|veth|br-|docker|virbr|cni|flannel|cali)/;
const SECTOR_BYTES = 512;

/** A /proc/stat cpu line's times. */
function cpuTimes(line: string): CpuTimes {
  // user nice system idle iowait irq softirq steal; guest time is already inside user.
  const [user = 0, nice = 0, system = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0] = line
    .trim()
    .split(/\s+/)
    .slice(1)
    .map(Number);
  return { user: user + nice, system: system + irq + softirq, iowait, steal, idle };
}

/** /proc/stat's times for all cores together, then for each. */
export function parseStat(stat: string): { cpu: CpuTimes; cores: CpuTimes[] } {
  const lines = stat.split("\n");
  const cpuLine = lines.find((line) => line.startsWith("cpu "));
  if (!cpuLine) throw new Error("No cpu line in /proc/stat");
  return { cpu: cpuTimes(cpuLine), cores: lines.filter((line) => /^cpu\d+ /.test(line)).map((line) => cpuTimes(line)) };
}

/** All the time the times cover, busy or idle. */
export function jiffies({ user, system, iowait, steal, idle }: CpuTimes): number {
  return user + system + iowait + steal + idle;
}

/** "some avg10=… total=123" → 123, for the line starting with `kind`. */
function stallTotal(text: string, kind: "some" | "full"): number {
  const match = new RegExp(`^${kind} .*total=(\\d+)`, "m").exec(text);
  if (!match?.[1]) throw new Error(`No "${kind}" line in pressure file`);
  return Number(match[1]);
}

/** "some avg10=0.42 avg60=0.69 …" → 0.69, for the line starting with `kind`. */
function stallMinute(text: string, kind: "some" | "full"): number {
  const match = new RegExp(`^${kind} .*avg60=([\\d.]+)`, "m").exec(text);
  if (!match?.[1]) throw new Error(`No "${kind}" avg60 in pressure file`);
  return Number(match[1]);
}

function parseDiskstats(text: string): NonNullable<Counters["disks"]> {
  const disks: NonNullable<Counters["disks"]> = {};
  for (const line of text.split("\n")) {
    const fields = line.trim().split(/\s+/);
    const name = fields[2];
    if (fields.length < 10 || !name || !WHOLE_DISK.test(name)) continue;
    const read = Number(fields[5]) * SECTOR_BYTES;
    const written = Number(fields[9]) * SECTOR_BYTES;
    if (Number.isFinite(read) && Number.isFinite(written)) disks[name] = { read, written };
  }
  return disks;
}

function parseNetDev(text: string): NonNullable<Counters["interfaces"]> {
  const interfaces: NonNullable<Counters["interfaces"]> = {};
  for (const line of text.split("\n")) {
    const match = /^\s*([^:\s]+):\s*(.*)$/.exec(line);
    if (!match?.[1] || match[2] === undefined || VIRTUAL_INTERFACE.test(match[1])) continue;
    const fields = match[2].trim().split(/\s+/).map(Number);
    interfaces[match[1]] = { received: fields[0] ?? 0, sent: fields[8] ?? 0 };
  }
  return interfaces;
}

export function parseProc(files: ProcFiles, at: number): Counters {
  const counter = (name: string) => {
    const match = new RegExp(`^${name} (\\d+)`, "m").exec(files.stat);
    return match?.[1] ? Number(match[1]) : null;
  };
  const meminfo = new Map(
    files.meminfo.split("\n").flatMap((line) => {
      const match = /^(\w+):\s+(\d+)/.exec(line);
      return match?.[1] && match[2] ? [[match[1], Number(match[2]) * 1024] as const] : [];
    }),
  );
  const [one = 0, five = 0, fifteen = 0] = files.loadavg.trim().split(/\s+/).map(Number);
  return {
    at,
    ...parseStat(files.stat),
    memory: {
      total: meminfo.get("MemTotal") ?? 0,
      available: meminfo.get("MemAvailable") ?? meminfo.get("MemFree") ?? 0,
      swapTotal: meminfo.get("SwapTotal") ?? 0,
      swapFree: meminfo.get("SwapFree") ?? 0,
    },
    load: { one, five, fifteen, running: counter("procs_running"), blocked: counter("procs_blocked") },
    pressure: files.pressure && {
      cpu: stallTotal(files.pressure.cpu, "some"),
      memory: stallTotal(files.pressure.memory, "some"),
      memoryFull: stallTotal(files.pressure.memory, "full"),
      io: stallTotal(files.pressure.io, "some"),
      ioFull: stallTotal(files.pressure.io, "full"),
    },
    stallMinute: files.pressure && {
      memory: stallMinute(files.pressure.memory, "some"),
      memoryFull: stallMinute(files.pressure.memory, "full"),
      io: stallMinute(files.pressure.io, "some"),
      ioFull: stallMinute(files.pressure.io, "full"),
    },
    disks: parseDiskstats(files.diskstats),
    interfaces: parseNetDev(files.netDev),
  };
}

function cpuPercents(before: CpuTimes, after: CpuTimes) {
  const delta = (key: keyof CpuTimes) => Math.max(0, after[key] - before[key]);
  const spent = { user: delta("user"), system: delta("system"), iowait: delta("iowait"), steal: delta("steal"), idle: delta("idle") };
  const total = jiffies(spent);
  const pct = (value: number) => (total > 0 ? (value / total) * 100 : 0);
  // iowait is idle time with I/O outstanding: shown, but not busy.
  return {
    busy: pct(spent.user + spent.system + spent.steal),
    user: pct(spent.user),
    system: pct(spent.system),
    iowait: pct(spent.iowait),
    steal: pct(spent.steal),
  };
}

/** Per-second change of `key`, summed over the entries both reads have; ones that came or went between them are skipped. */
function rate<Key extends string>(
  before: Record<string, Record<Key, number>>,
  after: Record<string, Record<Key, number>>,
  key: Key,
  seconds: number,
): number {
  let total = 0;
  for (const [name, now] of Object.entries(after)) {
    const then = before[name];
    // A counter that went backwards was reset: its interface or device restarted.
    if (then) total += Math.max(0, now[key] - then[key]) / seconds;
  }
  return total;
}

export function measure(before: Counters, after: Counters): Sample {
  const seconds = Math.max(0.001, (after.at - before.at) / 1000);
  const { total, available, swapTotal, swapFree } = after.memory;
  const stalls = before.pressure && after.pressure ? { before: before.pressure, after: after.pressure } : null;
  // Stall totals are microseconds: per second of interval, 10,000 of them make one percent.
  const stalled = (key: keyof NonNullable<Counters["pressure"]>) =>
    stalls ? Math.min(100, Math.max(0, stalls.after[key] - stalls.before[key]) / (seconds * 10_000)) : 0;
  return {
    at: after.at,
    cpu: cpuPercents(before.cpu, after.cpu),
    cores: after.cores.map((core, index) => {
      const previous = before.cores[index];
      return previous ? cpuPercents(previous, core).busy : 0;
    }),
    memory: {
      usedPct: total > 0 ? ((total - available) / total) * 100 : 0,
      used: total - available,
      total,
      swapPct: swapTotal > 0 ? ((swapTotal - swapFree) / swapTotal) * 100 : null,
    },
    load: { ...after.load, cores: after.cores.length },
    pressure: stalls && {
      cpu: stalled("cpu"),
      memory: stalled("memory"),
      memoryFull: stalled("memoryFull"),
      io: stalled("io"),
      ioFull: stalled("ioFull"),
    },
    stallMinute: after.stallMinute,
    disk:
      before.disks && after.disks
        ? { read: rate(before.disks, after.disks, "read", seconds), written: rate(before.disks, after.disks, "written", seconds) }
        : null,
    network:
      before.interfaces && after.interfaces
        ? {
            received: rate(before.interfaces, after.interfaces, "received", seconds),
            sent: rate(before.interfaces, after.interfaces, "sent", seconds),
          }
        : null,
  };
}
