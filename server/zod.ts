import { z } from "zod";

/** Parses an array leniently, dropping elements that do not match `item` so one odd entry cannot hide the rest. */
export function lenientArray<Item extends z.ZodType>(item: Item) {
  return z
    .array(z.unknown())
    .catch([])
    .transform((values) =>
      values.flatMap((value) => {
        const parsed = item.safeParse(value);
        return parsed.success ? [parsed.data] : [];
      }),
    );
}
