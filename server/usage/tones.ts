import { balanceToneFromRemaining, type UsageWindow } from "@getpaseo/plugin/server/usage";
import { type Tone, worstTone } from "../../shared/tone";

const SDK_TONE: Record<NonNullable<UsageWindow["tone"]>, Tone> = {
  default: "ok",
  ok: "ok",
  warning: "warning",
  danger: "danger",
};

/** Four-tier usage scale: <50% ok (green), 50–79% warning (yellow), 80–89% high (orange), >=90% danger (red). */
export function usageTone(usedPct: number): Tone {
  if (usedPct >= 90) return "danger";
  if (usedPct >= 80) return "high";
  if (usedPct >= 50) return "warning";
  return "ok";
}

/** Usage thresholds, or omp's own verdict when that is worse. */
export function toneOf(base: Tone, status: string | undefined): Tone {
  if (status === "exhausted") return "danger";
  return status === "warning" ? worstTone([base, "warning"]) : base;
}

/** Tone for a balance: by its share used, else an explicit SDK tone or whether it ran out. */
export function balanceTone(usedPct: number | null, remaining: number | null | undefined, fallback?: UsageWindow["tone"]): Tone {
  if (usedPct !== null) return usageTone(usedPct);
  return SDK_TONE[fallback ?? balanceToneFromRemaining(remaining) ?? "default"];
}
