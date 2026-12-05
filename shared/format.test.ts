import { expect, it } from "vitest";
import { ago, clockTime, countdown, DAY_MS, epoch, errorMessage, MINUTE_MS, plural, usd } from "./format";

it("rolls countdowns over at unit boundaries and shows at most two units", () => {
  expect(countdown(59.6 * MINUTE_MS)).toBe("1h");
  expect(countdown(234 * MINUTE_MS)).toBe("3h 54m");
  expect(countdown(43 * 60 * MINUTE_MS)).toBe("1d 19h");
  expect(countdown(48 * 60 * MINUTE_MS)).toBe("2d");
  expect(countdown(-5)).toBe("0m");
});

it("keeps only the largest unit when asked, rounding down", () => {
  expect(countdown(234 * MINUTE_MS, { largest: true })).toBe("3h");
  expect(countdown(47 * 60 * MINUTE_MS, { largest: true })).toBe("1d");
  expect(countdown(45 * MINUTE_MS, { largest: true })).toBe("45m");
});

it("parses valid ISO timestamps and returns null for absent or invalid input", () => {
  expect(epoch("2026-11-01T12:00:00Z")).toBe(Date.UTC(2026, 10, 1, 12, 0, 0));
  expect(epoch("not-a-date")).toBeNull();
  expect(epoch(null)).toBeNull();
  expect(epoch(undefined)).toBeNull();
});

it("shows weekday within six days and month-day a week or more away", () => {
  // Wed Oct 14, 2026 local
  const now = new Date(2026, 9, 14, 12, 0, 0).getTime();
  expect(clockTime(now + 2 * DAY_MS, now)).toMatch(/^Fri /);
  expect(clockTime(now + 7 * DAY_MS, now)).toMatch(/^Oct 21, /);
});

it("formats relative ages, plurals, errors, and dollars", () => {
  expect(ago(30_000)).toBe("just now");
  expect(ago(5 * MINUTE_MS)).toBe("5m ago");
  expect(plural(1, "reply", "replies")).toBe("1 reply");
  expect(plural(3, "reply", "replies")).toBe("3 replies");
  expect(errorMessage(new Error("boom"))).toBe("boom");
  expect(errorMessage("plain")).toBe("plain");
  expect(usd(74.9)).toBe("$74.90");
});
