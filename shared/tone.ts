import { z } from "zod";

export const toneSchema = z.enum(["ok", "warning", "high", "danger"]);
export type Tone = z.infer<typeof toneSchema>;

/** The worse the tone, the higher. */
export const TONE_RANK: Record<Tone, number> = { ok: 0, warning: 1, high: 2, danger: 3 };

export function worstTone(tones: Iterable<Tone>): Tone {
  let worst: Tone = "ok";
  for (const tone of tones) if (TONE_RANK[tone] > TONE_RANK[worst]) worst = tone;
  return worst;
}
