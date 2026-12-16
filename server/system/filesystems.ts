import { readFile, statfs } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import type { Failures } from "./failures";
import { type Filesystem, type Mount, parseMounts } from "./mounts";

/** Fullness moves slowly, and a statfs on a network mount is a round trip. */
export const FILESYSTEM_MS = 10_000;
/** A statfs slower than this is left running, and its mount skipped until it returns. */
const STATFS_WAIT_MS = 2_000;
/** Each stuck statfs holds one of libuv's four threads, which the rest of the daemon needs too. */
const MAX_PENDING_STATFS = 2;

async function readMounts(): Promise<Mount[]> {
  if (process.platform === "linux") return parseMounts(await readFile("/proc/self/mountinfo", "utf8"));
  return [{ path: "/", type: "", source: "" }];
}

/** How full each mounted filesystem is, as of its last statfs that returned. */
export function createFilesystemReader({ attempt }: Failures, signal: AbortSignal) {
  const filesystems = new Map<string, Filesystem>();
  let statting = false;
  let initialReadDone = false;
  /** Mounts whose statfs has not returned. */
  const pending = new Set<string>();

  /** Mounts the plugin may not look into, docker's volumes among them, are left out, as df does. */
  const statMount = async (mount: Mount) => {
    try {
      const stats = await statfs(mount.path);
      if (stats.blocks > 0) filesystems.set(mount.path, { ...mount, at: Date.now(), stats });
      else filesystems.delete(mount.path);
    } catch {
      filesystems.delete(mount.path);
    } finally {
      pending.delete(mount.path);
    }
  };

  const statAll = async () => {
    if (statting) return;
    statting = true;
    await attempt("filesystems", async () => {
      const mounts = await readMounts();
      const paths = new Set(mounts.map((mount) => mount.path));
      for (const mounted of filesystems.keys()) if (!paths.has(mounted)) filesystems.delete(mounted);
      for (const mount of mounts) {
        if (signal.aborted) break;
        if (pending.has(mount.path)) continue;
        // Past this many stuck, the rest go stale rather than starve the daemon's own file reads.
        if (pending.size >= MAX_PENDING_STATFS) break;
        pending.add(mount.path);
        // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time; a dead network mount's never returns, and its last reading stays, aging, until it does
        await Promise.race([statMount(mount), sleep(STATFS_WAIT_MS, undefined, { signal }).catch(() => {})]);
      }
    });
    statting = false;
    initialReadDone = true;
  };

  return { read: statAll, list: () => [...filesystems.values()], ready: () => initialReadDone };
}
