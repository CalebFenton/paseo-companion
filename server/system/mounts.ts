import type { StatsFs } from "node:fs";

/** A mounted filesystem, by the shortest path it is mounted at. */
export interface Mount {
  path: string;
  type: string;
  /** "/dev/sdb1", "192.0.2.10:/export". */
  source: string;
}

/** A mount's statfs at one moment. */
export interface Filesystem extends Mount {
  at: number;
  /** The fields read of the statfs result, so a test can give a plain object. */
  stats: Pick<StatsFs, "bsize" | "blocks" | "bfree" | "bavail" | "files" | "ffree">;
}

/**
 * Kernel and memory filesystems; container layers; read-only images, always full; and autofs,
 * which statfs would make mount.
 */
const SKIPPED_TYPES: Record<string, true> = {
  autofs: true,
  binfmt_misc: true,
  bpf: true,
  cgroup: true,
  cgroup2: true,
  configfs: true,
  debugfs: true,
  devpts: true,
  devtmpfs: true,
  efivarfs: true,
  fusectl: true,
  hugetlbfs: true,
  mqueue: true,
  nsfs: true,
  overlay: true,
  proc: true,
  pstore: true,
  ramfs: true,
  rpc_pipefs: true,
  securityfs: true,
  selinuxfs: true,
  squashfs: true,
  sysfs: true,
  tmpfs: true,
  tracefs: true,
};

/** /proc/self/mountinfo → one mount per filesystem, keeping the shortest path of its bind mounts. */
export function parseMounts(mountinfo: string): Mount[] {
  const byDevice = new Map<string, Mount>();
  for (const line of mountinfo.split("\n")) {
    // id parent major:minor root path options [optional…] - type source super-options
    const fields = line.split(" ");
    const separator = fields.indexOf("-", 6);
    const device = fields[2];
    const path = fields[4];
    const type = fields[separator + 1];
    const source = fields[separator + 2];
    if (separator < 0 || !device || !path || !type || source === undefined || SKIPPED_TYPES[type] === true) continue;
    // The kernel escapes space, tab, newline, and backslash in paths as octal.
    const mount = {
      path: path.replaceAll(/\\(\d{3})/g, (_match, octal: string) => String.fromCodePoint(Number.parseInt(octal, 8))),
      type,
      source,
    };
    const kept = byDevice.get(device);
    if (!kept || mount.path.length < kept.path.length) byDevice.set(device, mount);
  }
  return [...byDevice.values()];
}
