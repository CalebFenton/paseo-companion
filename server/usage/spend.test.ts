import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DAY_MS, HOUR_MS } from "../../shared/format";
import { hasApiKeyLogins } from "./omp-schema";
import { parseSessionEntries, readProfileSpend } from "./spend";
import { usageTone } from "./tones";

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function assistantLine(at: number, provider: string, cost: number, tokens: number) {
  return JSON.stringify({
    type: "message",
    timestamp: new Date(at).toISOString(),
    message: { role: "assistant", provider, usage: { totalTokens: tokens, cost: { total: cost } } },
  });
}

describe("usageTone", () => {
  it("maps usedPct into the four-tier green/yellow/orange/red scale", () => {
    expect(usageTone(0)).toBe("ok");
    expect(usageTone(49.9)).toBe("ok");
    expect(usageTone(50)).toBe("warning");
    expect(usageTone(79.9)).toBe("warning");
    expect(usageTone(80)).toBe("high");
    expect(usageTone(89.9)).toBe("high");
    expect(usageTone(90)).toBe("danger");
    expect(usageTone(100)).toBe("danger");
  });
});

describe("session spend", () => {
  it("parses assistant message usage lines and skips noise", () => {
    const now = 1_000 * DAY_MS;
    const content = [
      JSON.stringify({ type: "message", timestamp: new Date(now).toISOString(), message: { role: "user", content: "hi" } }),
      "not json",
      assistantLine(now - HOUR_MS, "anthropic", 1.25, 10_000),
      assistantLine(now - 2 * HOUR_MS, "openai-codex", 0.5, 4_000),
    ].join("\n");
    expect(parseSessionEntries(content)).toStrictEqual([
      { at: now - HOUR_MS, provider: "anthropic", costUsd: 1.25, tokens: 10_000 },
      { at: now - 2 * HOUR_MS, provider: "openai-codex", costUsd: 0.5, tokens: 4_000 },
    ]);
  });

  it("sums rolling 7-day spend per provider across project session files and ignores old or changes files", () => {
    dir = mkdtempSync(join(tmpdir(), "omp-spend-"));
    const now = 2_000 * DAY_MS;
    const sessions = join(dir, ".omp", "profiles", "keys", "agent", "sessions", "--repo--");
    mkdirSync(sessions, { recursive: true });
    const recent = join(sessions, "s1.jsonl");
    writeFileSync(
      recent,
      [
        assistantLine(now - 8 * DAY_MS, "anthropic", 99, 999_999),
        assistantLine(now - 2 * DAY_MS, "anthropic", 3.5, 50_000),
        assistantLine(now - HOUR_MS, "anthropic", 1.25, 20_000),
        assistantLine(now - HOUR_MS, "xai", 0.4, 5_000),
      ].join("\n"),
    );
    utimesSync(recent, new Date(now - HOUR_MS), new Date(now - HOUR_MS));
    // changes.jsonl is skipped even when recent.
    const changes = join(sessions, "changes.jsonl");
    writeFileSync(changes, assistantLine(now - HOUR_MS, "anthropic", 50, 100_000));
    utimesSync(changes, new Date(now - HOUR_MS), new Date(now - HOUR_MS));
    // Files older than 7d are skipped by mtime.
    const stale = join(sessions, "old.jsonl");
    writeFileSync(stale, assistantLine(now - HOUR_MS, "anthropic", 42, 100_000));
    utimesSync(stale, new Date(now - 9 * DAY_MS), new Date(now - 9 * DAY_MS));

    const spend = readProfileSpend("keys", now, { home: dir, env: {}, platform: "linux" });
    expect(spend["anthropic"]).toStrictEqual({ costUsd: 4.75, tokens: 70_000 });
    expect(spend["xai"]).toStrictEqual({ costUsd: 0.4, tokens: 5_000 });
  });

  it("detects api_key logins without throwing on arbitrary input", () => {
    expect(
      hasApiKeyLogins({ reports: [], accountsWithoutUsage: [{ provider: "anthropic", type: "api_key" }], disabledCredentials: [] }),
    ).toBe(true);
    expect(
      hasApiKeyLogins({ reports: [], accountsWithoutUsage: [{ provider: "anthropic", type: "oauth" }], disabledCredentials: [] }),
    ).toBe(false);
    expect(hasApiKeyLogins(null)).toBe(false);
  });
});
