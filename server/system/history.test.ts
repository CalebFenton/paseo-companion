import { describe, expect, it } from "vitest";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../../shared/format";
import { createHistory } from "./history";

describe("createHistory", () => {
  it("closes a minute with average and peak to tenths and trims minutes older than 7 days", () => {
    const base = 100 * DAY_MS;
    const stale = { at: base - 8 * DAY_MS, values: { cpu: [10, 20] as [number, number] } };
    const recent = { at: base - 2 * DAY_MS, values: { cpu: [30, 40] as [number, number] } };
    const history = createHistory([stale, recent]);

    expect(history.add(base + 1_000, { cpu: 10.14, disk: null })).toBeNull();
    expect(history.add(base + 3_000, { cpu: 20.16, disk: null })).toBeNull();
    const closed = history.add(base + MINUTE_MS + 1_000, { cpu: 50, disk: null });

    expect(closed).toStrictEqual({ at: base, values: { cpu: [15.2, 20.2], disk: null } });
    // Stale 8-day-old minute is evicted once a new minute closes; recent 2-day-old minute remains.
    const sevenDay = history.rows(base - 10 * DAY_MS, base + MINUTE_MS + 1_000);
    expect(sevenDay.map(({ at }) => at)).toStrictEqual([recent.at, base, base + MINUTE_MS]);
  });

  it("splices persisted minutes before the first fine sample after a restart", () => {
    const restart = 200 * HOUR_MS;
    const persisted = [
      { at: restart - 5 * MINUTE_MS, values: { cpu: [15, 25] as [number, number] } },
      { at: restart - MINUTE_MS, values: { cpu: [20, 30] as [number, number] } },
      // Overlaps the minute of the first fine sample, so fine samples take over from restart onward.
      { at: restart, values: { cpu: [99, 99] as [number, number] } },
    ];
    const history = createHistory(persisted);
    history.add(restart + 2_000, { cpu: 40 });
    history.add(restart + 4_000, { cpu: 45 });

    const rows = history.rows(restart - 10 * MINUTE_MS, restart + 4_000);
    expect(rows).toStrictEqual([
      persisted[0],
      persisted[1],
      { at: restart + 2_000, values: { cpu: [40, 40] } },
      { at: restart + 4_000, values: { cpu: [45, 45] } },
    ]);
  });
});
