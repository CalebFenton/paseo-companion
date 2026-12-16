import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { UsageView } from "../../shared/usage";
import { formatUsageForAgent } from "./tool";

const view = z
  .object({ view: z.custom<UsageView>() })
  .parse(JSON.parse(readFileSync(new URL("../../fixtures/usage.view.json", import.meta.url), "utf8"))).view;
const now = z
  .object({ now: z.number() })
  .parse(JSON.parse(readFileSync(new URL("../../fixtures/usage.input.json", import.meta.url), "utf8"))).now;

describe("formatUsageForAgent", () => {
  it("formats ranked accounts concisely in use order and filters by vendor", () => {
    const all = formatUsageForAgent(view, now);
    expect(all.split("\n")[0]).toContain("1. Codex · dev@acme.dev [default]: USE FIRST");
    expect(all).toContain("REDEEM RESET");
    expect(all).toContain("Errors:");

    const claude = formatUsageForAgent(view, now, "claude");
    const lines = claude.split("\n").filter((line) => !line.startsWith("Errors:"));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => line.includes("Claude"))).toBe(true);

    expect(formatUsageForAgent(view, now, "nonexistent")).toContain('No accounts matching "nonexistent".');
  });
});
