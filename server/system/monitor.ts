import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { cpus, freemem, homedir, hostname, loadavg, totalmem } from "node:os";
import { dirname, join } from "node:path";
import { DAY_MS } from "../../shared/format";
import { PLUGIN_ID } from "../../shared/plugin";
import { SAMPLE_MS, type SystemAlert, type SystemRequest, type SystemView } from "../../shared/system";
import { type AlertState, describeAlerts, NO_ALERTS, nextAlerts } from "./alerts";
import { pointOf } from "./charts";
import { createFailures, unexpected } from "./failures";
import { createFilesystemReader, FILESYSTEM_MS } from "./filesystems";
import { COARSE_MS, createHistory, type Row, rowSchema } from "./history";
import { type Counters, type CpuTimes, measure, type ProcFiles, parseProc, type Sample } from "./proc";
import { createProcessWatch, type Watcher } from "./top-processes";
import { buildSystemView } from "./view";

async function readProc(name: string): Promise<string> {
  return readFile(`/proc/${name}`, "utf8");
}

async function readLinux(): Promise<ProcFiles> {
  const [stat, meminfo, loadavgText, diskstats, netDev] = await Promise.all([
    readProc("stat"),
    readProc("meminfo"),
    readProc("loadavg"),
    readProc("diskstats"),
    readProc("net/dev"),
  ]);
  // Kernels built without PSI have no /proc/pressure.
  const pressure = await Promise.all([readProc("pressure/cpu"), readProc("pressure/memory"), readProc("pressure/io")]).then(
    ([cpu, memory, io]) => ({ cpu, memory, io }),
    () => null,
  );
  return { stat, meminfo, loadavg: loadavgText, diskstats, netDev, pressure };
}

/** Elsewhere, macOS included, Node's view: no pressure, disk, network, or swap. */
function readPortable(at: number): Counters {
  const cores = cpus().map(({ times }) => ({
    user: times.user + times.nice,
    system: times.sys + times.irq,
    iowait: 0,
    steal: 0,
    idle: times.idle,
  }));
  const total = (key: keyof CpuTimes) => cores.reduce((sum, core) => sum + core[key], 0);
  const cpu = { user: total("user"), system: total("system"), iowait: 0, steal: 0, idle: total("idle") };
  const [one = 0, five = 0, fifteen = 0] = loadavg();
  return {
    at,
    cpu,
    cores,
    memory: { total: totalmem(), available: freemem(), swapTotal: 0, swapFree: 0 },
    load: { one, five, fifteen, running: null, blocked: null },
    pressure: null,
    stallMinute: null,
    disks: null,
    interfaces: null,
  };
}

/** The last week's minutes, rewriting the file without older ones and any line a crash tore. */
async function trimMinutes(path: string, now: number): Promise<Row[]> {
  const text = await readFile(path, "utf8").catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
    throw error;
  });
  const minutes = text.split("\n").flatMap((line) => {
    if (!line) return [];
    try {
      const row = rowSchema.safeParse(JSON.parse(line));
      return row.success && row.data.at >= now - COARSE_MS ? [row.data] : [];
    } catch {
      return [];
    }
  });
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, minutes.map((row) => `${JSON.stringify(row)}\n`).join(""));
  return minutes;
}

/**
 * Samples this host while the plugin runs, persisting closed minutes under PASEO_HOME, and reads how
 * full each filesystem is. `sampled` runs after each sample, failed ones included.
 */
export function createSystemMonitor(sampled: () => void, onAlerts?: (host: string, list: SystemAlert[]) => void) {
  const path = join(process.env["PASEO_HOME"] ?? join(homedir(), ".paseo"), "plugin-data", PLUGIN_ID, "system-history.jsonl");
  const host = hostname();
  let history = createHistory([]);
  let previous: Counters | null = null;
  let latest: Sample | null = null;
  /** Kept between samples, so alerts start and clear with hysteresis. */
  let alerts: AlertState = NO_ALERTS;
  let sampling = false;
  const failures = createFailures();
  const { attempt } = failures;
  const timers: ReturnType<typeof setInterval>[] = [];
  const lifetime = new AbortController();
  const filesystems = createFilesystemReader(failures, lifetime.signal);
  const processes = createProcessWatch(failures, lifetime.signal);

  const sample = async () => {
    // A read slower than the interval, on a swamped host, skips the ticks it overlaps.
    if (sampling) return;
    sampling = true;
    await attempt("sample", async () => {
      const at = Date.now();
      const counters = process.platform === "linux" ? parseProc(await readLinux(), at) : readPortable(at);
      const before = previous;
      previous = counters;
      if (!before) return;
      latest = measure(before, counters);
      const mounts = filesystems.list();
      alerts = nextAlerts(alerts, { latest, filesystems: mounts, now: latest.at });
      if (filesystems.ready()) onAlerts?.(host, describeAlerts(alerts, { latest, filesystems: mounts }));
      const closed = history.add(latest.at, pointOf(latest));
      if (!closed) return;
      await attempt("history", async () => {
        await appendFile(path, `${JSON.stringify(closed)}\n`);
        // Start trims the file too, but a plugin can run for weeks.
        if (closed.at % DAY_MS === 0) await trimMinutes(path, closed.at);
      });
    });
    sampling = false;
    if (!lifetime.signal.aborted) sampled();
  };

  /** `job` now and every `ms`. */
  const repeat = (job: () => Promise<void>, ms: number) => {
    const run = () => {
      job().catch(unexpected);
    };
    run();
    timers.push(setInterval(run, ms));
  };

  const start = async () => {
    await attempt("history", async () => {
      history = createHistory(await trimMinutes(path, Date.now()));
    });
    if (lifetime.signal.aborted) return;
    repeat(sample, SAMPLE_MS);
    repeat(filesystems.read, FILESYSTEM_MS);
  };
  start().catch(unexpected);

  return {
    view: ({ history: request }: SystemRequest, watcher: Watcher): SystemView => {
      const linux = process.platform === "linux";
      if (request && linux) processes.watch(watcher);
      return buildSystemView({
        host,
        latest,
        history,
        filesystems: filesystems.list(),
        processes: linux ? (processes.latest() ?? "measuring") : null,
        request,
        now: Date.now(),
        error: failures.message(),
        alerts,
      });
    },
    stop: () => {
      lifetime.abort();
      for (const timer of timers) clearInterval(timer);
    },
  };
}
