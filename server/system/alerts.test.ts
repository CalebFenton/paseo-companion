import { expect, it } from "vitest";
import { type AlertState, describeAlerts, NO_ALERTS, nextAlerts, PRESSURE_HOLD_MS, shortLabel } from "./alerts";
import type { Filesystem } from "./mounts";
import type { Sample } from "./proc";

/** A sample whose only reading that matters is memory's 60 s stall averages: `full` of all programs, a quarter more of some. */
function memoryStalled(full: number): Sample {
  return {
    at: 0,
    cpu: { busy: 0, user: 0, system: 0, iowait: 0, steal: 0 },
    cores: [],
    memory: { usedPct: 0, used: 0, total: 0, swapPct: null },
    load: { one: 0, five: 0, fifteen: 0, running: null, blocked: null, cores: 1 },
    pressure: null,
    stallMinute: { memory: full * 1.25, memoryFull: full, io: 0, ioFull: 0 },
    disk: null,
    network: null,
  };
}

/** `/srv/data` with `usedPct` of its 1,000 blocks of 1 MiB used and no root reserve. */
function disk(usedPct: number): Filesystem {
  const free = 1_000 - usedPct * 10;
  return {
    path: "/srv/data",
    type: "ext4",
    source: "/dev/sdb1",
    at: 0,
    stats: { bsize: 1024 * 1024, blocks: 1_000, bfree: free, bavail: free, files: 0, ffree: 0 },
  };
}

/** The state after `/srv/data` is read at `usedPct`. */
function fill(state: AlertState, usedPct: number): AlertState {
  return nextAlerts(state, { latest: null, filesystems: [disk(usedPct)], now: 0 });
}

/** The state after each memory `full` reading, one per `step` ms, starting from `state`. */
function replay(state: AlertState, readings: number[], step = 30_000): boolean[] {
  let current = state;
  return readings.map((full, index) => {
    current = nextAlerts(current, { latest: memoryStalled(full), filesystems: [], now: index * step });
    return current.pressure["memory-pressure"].active;
  });
}

it("starts a pressure alert only once the stall has stayed at 10% or more for two minutes", () => {
  // Every 30 s: a blip that drops back resets the hold; then 12% from 60 s on reaches two minutes at 180 s.
  expect(replay(NO_ALERTS, [12, 4, 12, 12, 12, 12, 12])).toStrictEqual([false, false, false, false, false, false, true]);
  expect(PRESSURE_HOLD_MS).toBe(120_000);
});

it("keeps a pressure alert up until the stall has stayed below 5% for two minutes", () => {
  const up = nextAlerts(NO_ALERTS, { latest: memoryStalled(12), filesystems: [], now: 0 });
  const active: AlertState = { ...up, pressure: { ...up.pressure, "memory-pressure": { active: true, since: null } } };
  // 7% is under the start level but not under the clear level, so it holds the alert without counting toward clearing.
  expect(replay(active, [7, 3, 3, 3, 3, 3])).toStrictEqual([true, true, true, true, true, false]);
});

it("drops pressure alerts on a host without /proc/pressure", () => {
  const active: AlertState = { ...NO_ALERTS, pressure: { ...NO_ALERTS.pressure, "memory-pressure": { active: true, since: null } } };
  const next = nextAlerts(active, { latest: { ...memoryStalled(0), stallMinute: null }, filesystems: [], now: 0 });
  expect(next.pressure["memory-pressure"].active).toBe(false);
});

it("starts a filesystem alert at 85% and clears it only below 83%", () => {
  expect(fill(NO_ALERTS, 84).filesystems).toStrictEqual([]);
  const up = fill(NO_ALERTS, 85);
  expect(up.filesystems).toStrictEqual(["/srv/data"]);
  expect(fill(up, 83).filesystems).toStrictEqual(["/srv/data"]);
  expect(fill(up, 82).filesystems).toStrictEqual([]);
});

it("words a filesystem alert that is past its start level but above its clear level as a warning", () => {
  const state: AlertState = { ...NO_ALERTS, filesystems: ["/srv/data"] };
  expect(describeAlerts(state, { latest: null, filesystems: [disk(84)] })).toStrictEqual([
    {
      id: "filesystem:/srv/data",
      kind: "filesystem",
      label: "/srv/data",
      text: "84% · 160 MiB free",
      short: "/srv/data 84%",
      tone: "warning",
      detail: "/srv/data is 84% full: 160 MiB free of 1000 MiB.",
    },
  ]);
});

it("shortens a long path from the left, at a slash", () => {
  expect(shortLabel("/var/lib/docker/volumes")).toBe("…/docker/volumes");
  expect(shortLabel("/srv/data")).toBe("/srv/data");
  expect(shortLabel("/averyveryverylongname")).toBe("…eryverylongname");
});
