import { readdirSync, readFileSync } from "node:fs";
import { readFile, readlink } from "node:fs/promises";
import { homedir } from "node:os";
import { setImmediate, setTimeout as sleep } from "node:timers/promises";
import type { PluginSubscriptionContext } from "@getpaseo/plugin/server";
import { SAMPLE_MS } from "../../shared/system";
import { type Failures, unexpected } from "./failures";
import { busiestProcesses, type ProcessCounters, type ProcessFiles, parseProcesses, topProcess } from "./processes";
import type { ProcessesInput } from "./view";

/** Every process's CPU time is read this often while a System screen is open. */
const PROCESS_MS = 10_000;
const TOP_PROCESSES = 10;
/** Processes read synchronously between yields to the event loop. */
const PROCESS_CHUNK = 500;

/**
 * /proc/stat and every process's stat. Synchronous, in chunks: through libuv's threads the same
 * reads take ten times the CPU (750 ms against 75 ms for 3,800 processes).
 */
async function readProcessFiles(): Promise<ProcessFiles> {
  const pids = readdirSync("/proc").filter((name) => /^\d+$/.test(name));
  const processes: Record<string, string> = {};
  for (const [index, pid] of pids.entries()) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- yields to the event loop between chunks
    if (index > 0 && index % PROCESS_CHUNK === 0) await setImmediate();
    try {
      processes[pid] = readFileSync(`/proc/${pid}/stat`, "utf8");
    } catch {
      // It exited since the listing.
    }
  }
  return { stat: readFileSync("/proc/stat", "utf8"), processes };
}

/** Details only the busiest get; a process gone meanwhile, or another user's cwd, reads as null. */
async function readTopProcess(pid: number) {
  const [status, cmdline, cwd] = await Promise.all([
    readFile(`/proc/${pid}/status`, "utf8").catch(() => null),
    readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => null),
    readlink(`/proc/${pid}/cwd`).catch(() => null),
  ]);
  return { status, cmdline, cwd };
}

/** A subscription that wants history; it gets the process rows while its signal has not aborted. */
export type Watcher = Pick<PluginSubscriptionContext, "paseo" | "signal">;

/**
 * Every process's CPU time while any watcher is subscribed; the first rows come a sample interval
 * after the first subscribes. Checked before each read, not on abort, so a screen that subscribes
 * again, as a range change does, keeps its rows.
 */
export function createProcessWatch({ attempt, clear }: Failures, signal: AbortSignal) {
  const watchers = new Set<Watcher>();
  let watching = false;
  let processes: ProcessesInput | null = null;

  const poll = async () => {
    watching = true;
    let before: ProcessCounters | null = null;
    const measureProcesses = async () => {
      const counters = parseProcesses(await readProcessFiles(), Date.now());
      const earlier = before;
      before = counters;
      if (!earlier) return;
      const [watcher] = watchers;
      const [top, workspaces] = await Promise.all([
        Promise.all(
          busiestProcesses(earlier, counters, TOP_PROCESSES).map(async (busy) => topProcess(busy, await readTopProcess(busy.pid))),
        ),
        // Without them, rows just lack their workspace.
        watcher?.paseo.workspaces.list().then(
          ({ entries }) => entries,
          () => [],
        ) ?? [],
      ]);
      processes = { seconds: (counters.at - earlier.at) / 1000, top, workspaces, home: homedir() };
    };
    while (watchers.size > 0 && !signal.aborted) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- polls: each read waits out the last one's interval
      await attempt("processes", measureProcesses);
      // Rejects on stop, which the loop's condition then sees.
      // oxlint-disable-next-line eslint/no-await-in-loop -- the poll interval
      await sleep(processes ? PROCESS_MS : SAMPLE_MS, undefined, { signal }).catch(() => {});
    }
    watching = false;
    processes = null;
    clear("processes");
  };

  return {
    /** Subscribes `watcher` until its signal aborts, starting the reads if none are running. */
    watch: (watcher: Watcher) => {
      if (watcher.signal.aborted || watchers.has(watcher)) return;
      watchers.add(watcher);
      watcher.signal.addEventListener(
        "abort",
        () => {
          watchers.delete(watcher);
        },
        { once: true },
      );
      if (!watching) poll().catch(unexpected);
    },
    /** The busiest processes as last measured; null until the second read. */
    latest: () => processes,
  };
}
