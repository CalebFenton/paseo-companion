/**
 * Fails when a file to be committed holds text that identifies the owner or host, such as in
 * fixtures captured from a live machine.
 *
 * Two layers of rules run on every file:
 * - Built in: MAC addresses (except `aa:bb:cc:dd:ee:xx`, all-0, all-f), RFC 1918 private IPv4
 *   addresses (use RFC 5737 `192.0.2.0/24` instead), and `/home/<user>` or `/Users/<user>` paths
 *   outside neutral names (`me`, `dev`, `user`, `example`, `runner`).
 * - Owner patterns: one case-insensitive regex per line (`#` starts a comment), loaded from
 *   `~/.config/private-patterns` and `<git-common-dir>/private-patterns`. Both paths sit outside
 *   the working tree, so every worktree shares them and they can never be committed. On
 *   `GITHUB_ACTIONS`, where neither file exists, the built-in rules still run.
 *
 *   node scripts/check-private.ts <file>...
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const MAC_PATTERN = /(?<![0-9a-f:])(?:[0-9a-f]{2}:){5}[0-9a-f]{2}(?![0-9a-f:])/gi;
const MAC_PLACEHOLDER = /^(?:aa:bb:cc:dd:ee:[0-9a-f]{2}|00(?::00){5}|ff(?::ff){5})$/i;
const PRIVATE_IPV4_PATTERN =
  /(?<![0-9.])(?:10(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}|192\.168(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){2})(?![0-9.])/g;
const HOME_PATH_PATTERN = /(?<![A-Za-z0-9._-])\/(?:home|Users)\/([A-Za-z0-9._-]+)/g;
const HOME_PLACEHOLDERS = new Set(["me", "dev", "user", "example", "runner"]);

function gitCommonDir(): string | null {
  try {
    const dir = execFileSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return dir === "" ? null : resolve(dir);
  } catch {
    return null;
  }
}

function patternFiles(): string[] {
  if (process.env["GITHUB_ACTIONS"] === "true") return [];
  const files = [join(homedir(), ".config", "private-patterns")];
  const commonDir = gitCommonDir();
  if (commonDir !== null) files.push(join(commonDir, "private-patterns"));
  return files.filter((file) => existsSync(file));
}

function loadOwnerPatterns(files: readonly string[]): RegExp[] {
  return files.flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"))
      .map((line) => new RegExp(line, "i")),
  );
}

function builtInFindings(line: string): string[] {
  const hits: string[] = [];
  for (const match of line.matchAll(MAC_PATTERN)) {
    if (!MAC_PLACEHOLDER.test(match[0])) hits.push("MAC address");
  }
  for (const _ of line.matchAll(PRIVATE_IPV4_PATTERN)) hits.push("private IPv4");
  for (const match of line.matchAll(HOME_PATH_PATTERN)) {
    const user = match[1]?.toLowerCase() ?? "";
    if (!HOME_PLACEHOLDERS.has(user)) hits.push(`home path (${match[0]})`);
  }
  return hits;
}

function lineFindings(line: string, ownerPatterns: readonly RegExp[]): string[] {
  const hits = builtInFindings(line);
  if (ownerPatterns.some((pattern) => pattern.test(line))) hits.push("owner pattern");
  return hits;
}

const ownerPatterns = loadOwnerPatterns(patternFiles());
const hits = process.argv.slice(2).flatMap((file) => {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line, index) => {
      const found = lineFindings(line, ownerPatterns);
      return found.length > 0 ? [`${file}:${index + 1}: ${found.join(", ")}`] : [];
    });
});

if (hits.length > 0) {
  console.error(
    ["Private or identifying text found (replace with neutral placeholders like acme, example.org, /home/me, 192.0.2.0/24):", ...hits].join(
      "\n",
    ),
  );
  process.exitCode = 1;
}
