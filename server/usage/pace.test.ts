import { expect, it } from "vitest";
import { HOUR_MS, MINUTE_MS } from "../../shared/format";
import { runsOutAt } from "./pace";

const now = 1_000 * HOUR_MS;
/** A 5-hour window resetting in 3 hours: 2 hours in at the reading. */
const window = { usedPct: 60, resetsAt: now + 3 * HOUR_MS, durationMs: 5 * HOUR_MS, runsOutAt: null };

it("projects 100% from the average pace so far when that falls before the reset", () => {
  // 60% in 2 hours is 30% an hour: the last 40% takes 80 minutes.
  expect(runsOutAt(window, now, now)).toBe(now + 80 * MINUTE_MS);
  expect(runsOutAt({ ...window, usedPct: 30 }, now, now)).toBeNull();
});

it("counts from the reading, not from now", () => {
  // 60% in 1.5 hours: the last 40% takes an hour.
  expect(runsOutAt(window, now - HOUR_MS / 2, now)).toBe(now + HOUR_MS / 2);
});

it("waits for 1% of the window, at least a minute, before trusting the pace", () => {
  const start = now - 2 * HOUR_MS;
  expect(runsOutAt({ ...window, usedPct: 5 }, start + 2 * MINUTE_MS, now)).toBeNull();
  expect(runsOutAt({ ...window, usedPct: 5 }, start + 4 * MINUTE_MS, now)).not.toBeNull();
});

it("takes the source's own estimate before the reset, and none once the limit is reached or the window has reset", () => {
  expect(runsOutAt({ ...window, usedPct: 10, runsOutAt: now + HOUR_MS }, now, now)).toBe(now + HOUR_MS);
  expect(runsOutAt({ ...window, usedPct: 100 }, now, now)).toBeNull();
  expect(runsOutAt(window, now, now + 4 * HOUR_MS)).toBeNull();
});
