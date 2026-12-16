import { MINUTE_MS } from "../../shared/format";
import type { AlertKind, SystemAlert } from "../../shared/system";
import { TONE_RANK, type Tone, worstTone } from "../../shared/tone";
import { PRESSURE_LEVELS } from "./charts";
import type { Filesystem } from "./mounts";
import type { Sample } from "./proc";
import { bytes, formatPercent, type Levels, toneOf, twoFigures } from "./readings";

/** Space or inodes used, in percent, from which a filesystem warns, then is in danger. */
export const FULL_LEVELS: Levels = [85, 95];
/** A filesystem's alert clears below this, so one hovering at 85% does not come and go. */
const FULL_CLEAR = 83;
/** The 60 s `full` stall average from which a pressure alert starts, and below which it clears. */
const [PRESSURE_START] = PRESSURE_LEVELS;
const PRESSURE_CLEAR = 5;
/** How long a pressure reading stays past its start or clear level before the alert changes. */
export const PRESSURE_HOLD_MS = 2 * MINUTE_MS;
const LABEL_LENGTH = 16;

type PressureKind = Exclude<AlertKind, "filesystem">;

/** Whether a pressure alert is up, and since when its reading has been past the level that would change that. */
interface Hold {
  active: boolean;
  since: number | null;
}

/** What is alerting, kept between samples for hysteresis. */
export interface AlertState {
  /** Paths of the filesystems alerting. */
  filesystems: readonly string[];
  pressure: Readonly<Record<PressureKind, Hold>>;
}

export const NO_ALERTS: AlertState = {
  filesystems: [],
  pressure: { "memory-pressure": { active: false, since: null }, "io-pressure": { active: false, since: null } },
};

const PRESSURE: Record<PressureKind, { label: string; resource: string; key: "memory" | "io" }> = {
  "memory-pressure": { label: "Memory wait", resource: "memory", key: "memory" },
  "io-pressure": { label: "Disk wait", resource: "storage", key: "io" },
};

/** Space and inodes in use, as df counts them: blocks reserved for root are neither used nor free. */
export function filesystemUse({ bsize, blocks, bfree, bavail, files, ffree }: Filesystem["stats"]) {
  const used = (blocks - bfree) * bsize;
  const available = bavail * bsize;
  return {
    usedPct: used + available > 0 ? (used / (used + available)) * 100 : 0,
    inodesPct: files > 0 ? ((files - ffree) / files) * 100 : 0,
    available,
    total: blocks * bsize,
    freeInodes: ffree,
  };
}

/** The fuller of space and inodes. */
function fullness(filesystem: Filesystem): number {
  const { usedPct, inodesPct } = filesystemUse(filesystem.stats);
  return Math.max(usedPct, inodesPct);
}

/** The kernel's 60 s averages of programs waiting on `kind`'s resource (some) and of all of them stalled (full). */
function stalls(latest: Sample | null, kind: PressureKind): { some: number; full: number } | null {
  const minute = latest?.stallMinute;
  if (!minute) return null;
  const { key } = PRESSURE[kind];
  return { some: minute[key], full: minute[key === "memory" ? "memoryFull" : "ioFull"] };
}

/** The hold after a reading: it flips once the reading has stayed past the level for `PRESSURE_HOLD_MS`. */
function nextHold(previous: Hold, full: number | null, now: number): Hold {
  if (full === null) return NO_ALERTS.pressure["memory-pressure"];
  const crossing = previous.active ? full < PRESSURE_CLEAR : full >= PRESSURE_START;
  if (!crossing) return { active: previous.active, since: null };
  const since = previous.since ?? now;
  return now - since >= PRESSURE_HOLD_MS ? { active: !previous.active, since: null } : { active: previous.active, since };
}

export interface AlertReadings {
  latest: Sample | null;
  filesystems: readonly Filesystem[];
  now: number;
}

/**
 * What alerts after the latest readings. A filesystem starts at 85% of its space or inodes and clears
 * below 83%; pressure starts once its 60 s `full` average has stayed at 10% or more for two minutes,
 * and clears once it has stayed below 5% as long.
 */
export function nextAlerts(previous: AlertState, { latest, filesystems, now }: AlertReadings): AlertState {
  return {
    filesystems: filesystems
      .filter((filesystem) => {
        if (filesystem.stats.blocks <= 0) return false;
        const full = fullness(filesystem);
        return full >= FULL_LEVELS[0] || (previous.filesystems.includes(filesystem.path) && full >= FULL_CLEAR);
      })
      .map(({ path }) => path),
    pressure: {
      "memory-pressure": nextHold(previous.pressure["memory-pressure"], stalls(latest, "memory-pressure")?.full ?? null, now),
      "io-pressure": nextHold(previous.pressure["io-pressure"], stalls(latest, "io-pressure")?.full ?? null, now),
    },
  };
}

/** "/srv/data", or a longer path cut from the left at a slash where one falls: "…/docker/volumes". */
export function shortLabel(path: string): string {
  if (path.length <= LABEL_LENGTH) return path;
  const tail = path.slice(-(LABEL_LENGTH - 1));
  const slash = tail.indexOf("/");
  return `…${slash > 0 ? tail.slice(slash) : tail}`;
}

/** "1.2 M", "640 k", "12". */
function count(value: number): string {
  if (value >= 1_000_000) return `${twoFigures(value / 1_000_000)} M`;
  return value >= 1_000 ? `${twoFigures(value / 1_000)} k` : String(value);
}

/** An alert at least warns: one between its clear and start levels is still up. */
function alertTone(value: number, levels: Levels): Tone {
  return worstTone(["warning", toneOf(value, levels)]);
}

function filesystemAlert(filesystem: Filesystem): SystemAlert {
  const { path } = filesystem;
  const { usedPct, inodesPct, available, total, freeInodes } = filesystemUse(filesystem.stats);
  const label = shortLabel(path);
  const inodes = inodesPct > usedPct;
  const value = formatPercent(inodes ? inodesPct : usedPct);
  return {
    id: `filesystem:${path}`,
    kind: "filesystem",
    label,
    text: inodes ? `inodes ${value} · ${count(freeInodes)} free` : `${value} · ${bytes(available)} free`,
    short: `${label} ${inodes ? `inodes ${value}` : value}`,
    tone: alertTone(Math.max(usedPct, inodesPct), FULL_LEVELS),
    detail: inodes
      ? `${path} has used ${value} of its inodes: ${count(freeInodes)} free.`
      : `${path} is ${value} full: ${bytes(available)} free of ${bytes(total)}.`,
  };
}

function pressureAlert(kind: PressureKind, { some, full }: { some: number; full: number }): SystemAlert {
  const { label, resource } = PRESSURE[kind];
  return {
    id: kind,
    kind,
    label,
    text: `${formatPercent(some)} · fully stalled ${formatPercent(full)}`,
    short: `${label} ${formatPercent(full)}`,
    tone: alertTone(full, PRESSURE_LEVELS),
    detail: `${label}: over the last minute, programs waited for ${resource} ${formatPercent(some)} of the time, and all of them stalled ${formatPercent(full)}.`,
  };
}

/** The alerts that are up, worded, worst first: danger before warning, then the fuller filesystem, then pressure. */
export function describeAlerts(state: AlertState, { latest, filesystems }: Omit<AlertReadings, "now">): SystemAlert[] {
  const filesystemAlerts = filesystems
    .filter(({ path, stats }) => stats.blocks > 0 && state.filesystems.includes(path))
    .toSorted((first, second) => fullness(second) - fullness(first))
    .map((filesystem) => filesystemAlert(filesystem));
  const pressureAlerts = (["memory-pressure", "io-pressure"] as const).flatMap((kind) => {
    const reading = stalls(latest, kind);
    return state.pressure[kind].active && reading ? [pressureAlert(kind, reading)] : [];
  });
  return [...filesystemAlerts, ...pressureAlerts].toSorted((first, second) => TONE_RANK[second.tone] - TONE_RANK[first.tone]);
}
