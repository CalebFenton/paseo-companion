import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { PLUGIN_ID } from "../shared/plugin";

const ROOT = new URL("..", import.meta.url).pathname;
const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "paseo-hooks-"));
  dirs.push(dir);
  return dir;
}

function runPrivateCheck(files: readonly string[]) {
  return spawnSync(process.execPath, [join(ROOT, "scripts/check-private.ts"), ...files], {
    env: { ...process.env, GITHUB_ACTIONS: "true" },
    encoding: "utf8",
  });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

it("keeps PLUGIN_ID equal to paseo-plugin.json's id", () => {
  const manifest = z.object({ id: z.string() }).parse(JSON.parse(readFileSync(join(ROOT, "paseo-plugin.json"), "utf8")));
  expect(PLUGIN_ID).toBe(manifest.id);
});

describe("check-private.ts (anti-fail-open)", () => {
  it("rejects real MAC addresses, RFC 1918 IPv4, and personal home paths, and accepts neutral placeholders", () => {
    const dir = tempDir();
    const badMac = join(dir, "mac.txt");
    const badIp = join(dir, "ip.txt");
    const badHome = join(dir, "home.txt");
    const okFile = join(dir, "ok.txt");
    // Assembled dynamically so this test file itself triggers no private-text findings.
    writeFileSync(badMac, `iface ${["12", "34", "56", "78", "9a", "bc"].join(":")}\n`);
    writeFileSync(badIp, `host ${["192", "168", "10", "5"].join(".")}\n`);
    writeFileSync(badHome, `path ${["", "home", "alice", "repo"].join("/")}\n`);
    writeFileSync(okFile, "aa:bb:cc:dd:ee:01 192.0.2.10 /home/me/repo /home/dev/repo\n");

    const rejected = runPrivateCheck([badMac, badIp, badHome]);
    expect(rejected.status).toBe(1);
    expect(rejected.stderr).toContain("mac.txt:1: MAC address");
    expect(rejected.stderr).toContain("ip.txt:1: private IPv4");
    expect(rejected.stderr).toContain("home.txt:1: home path");
    expect(runPrivateCheck([okFile]).status).toBe(0);
  }, 15_000);
});

describe("run-hook.ts --check-lockfile (anti-fail-open)", () => {
  it("passes when package.json and package-lock.json agree and fails when they diverge", () => {
    const script = join(ROOT, "scripts/run-hook.ts");
    expect(() => execFileSync(process.execPath, [script, "--check-lockfile"], { cwd: ROOT, stdio: "pipe" })).not.toThrow();

    const dir = tempDir();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "demo", version: "1.0.1" }));
    writeFileSync(
      join(dir, "package-lock.json"),
      JSON.stringify({ name: "demo", version: "1.0.0", lockfileVersion: 3, packages: { "": { name: "demo", version: "1.0.0" } } }),
    );
    const result = spawnSync(process.execPath, [script, "--check-lockfile"], { cwd: dir, encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("version");
  }, 15_000);
});
