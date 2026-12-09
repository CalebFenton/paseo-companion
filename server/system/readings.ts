import type { Tone } from "../../shared/tone";

/** "4.3", "43": one decimal below 10, so a small reading keeps two figures where a whole number would round it away. */
export function twoFigures(value: number): string {
  return value < 10 ? value.toFixed(1) : String(Math.round(value));
}

/** "4.3%", "43%". */
export function formatPercent(value: number): string {
  return `${twoFigures(value)}%`;
}

const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];

/** "812 KiB", "1.4 GiB". */
export function bytes(value: number): string {
  let unit = 0;
  let scaled = value;
  while (scaled >= 1024 && unit < BYTE_UNITS.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? Math.round(scaled) : twoFigures(scaled)} ${BYTE_UNITS[unit]}`;
}

/** Readings from which a value warns, then is in danger. */
export type Levels = [warning: number, danger: number];

export function toneOf(value: number, levels: Levels | null): Tone {
  if (!levels) return "ok";
  if (value >= levels[1]) return "danger";
  return value >= levels[0] ? "warning" : "ok";
}

export function fraction(value: number, top: number): number {
  return Math.round((value / top) * 1000) / 1000;
}
