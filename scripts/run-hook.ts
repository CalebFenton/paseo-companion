/**
 * Clean-room entry point for prek's local JavaScript hooks:
 * - `--check-lockfile`: verifies package.json and package-lock.json agree, offline, without touching disk.
 * - `<script> [args...]`: ensures node_modules is installed and current with package-lock.json
 *   (important in fresh git worktrees), then runs `npm run --silent <script>`.
 *
 * Uses only Node built-ins so it runs before node_modules exists.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const MANIFEST_FIELDS = [
  "name",
  "version",
  "license",
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "engines",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJsonRecord(path: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(parsed)) {
    throw new Error(`${path} must be a JSON object`);
  }
  return parsed;
}

function checkLockfile(): number {
  if (!existsSync("package-lock.json")) {
    console.error("package-lock.json is missing. Run 'npm install' to generate it.");
    return 1;
  }
  const manifest = readJsonRecord("package.json");
  const lockfile = readJsonRecord("package-lock.json");
  const packages = lockfile["packages"];
  const root = isRecord(packages) ? packages[""] : null;
  if (!isRecord(root)) {
    console.error("package-lock.json has no root package entry. Run 'npm install' to regenerate it.");
    return 1;
  }
  const mismatched = MANIFEST_FIELDS.filter((field) => !isDeepStrictEqual(manifest[field], root[field]));
  if (mismatched.length > 0) {
    console.error(
      `package.json and package-lock.json disagree on: ${mismatched.join(", ")}.\nRun 'npm install' and stage package-lock.json.`,
    );
    return 1;
  }
  return 0;
}

function needsInstall(): boolean {
  const installedLock = join("node_modules", ".package-lock.json");
  if (!existsSync(installedLock)) return true;
  if (!existsSync("package-lock.json")) return false;
  return statSync("package-lock.json").mtimeMs > statSync(installedLock).mtimeMs;
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function withInstallLock(action: () => void): void {
  const key = createHash("sha256").update(process.cwd()).digest("hex").slice(0, 16);
  const lockDir = join(tmpdir(), `paseo-companion-npm-ci-${key}.lock`);
  const deadline = Date.now() + 300_000;
  for (;;) {
    try {
      mkdirSync(lockDir);
      break;
    } catch {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for install lock ${lockDir}`);
      sleepMs(250);
    }
  }
  try {
    action();
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}

function npmCommand(): string {
  return process.platform === "win32" ? "npm.cmd" : "npm";
}

function ensureInstalled(): void {
  if (!needsInstall()) return;
  withInstallLock(() => {
    if (!needsInstall()) return;
    console.error("run-hook: installing dependencies with 'npm ci --ignore-scripts' (fresh worktree or updated lockfile)");
    try {
      execFileSync(npmCommand(), ["ci", "--ignore-scripts"], { stdio: "inherit" });
    } catch {
      console.error("run-hook: 'npm ci --ignore-scripts' failed. Run 'npm install' or fix package-lock.json.");
      process.exit(1);
    }
  });
}

function runScript(script: string, extraArgs: readonly string[]): number {
  ensureInstalled();
  const args = ["run", "--silent", script, ...(extraArgs.length > 0 ? ["--", ...extraArgs] : [])];
  const result = spawnSync(npmCommand(), args, { stdio: "inherit" });
  if (result.error) {
    console.error(`run-hook: failed to start ${npmCommand()}: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}

const [command, ...rest] = process.argv.slice(2);
if (command === "--check-lockfile") {
  process.exitCode = checkLockfile();
} else if (command) {
  process.exitCode = runScript(command, rest);
} else {
  console.error("Usage: node scripts/run-hook.ts (--check-lockfile | <npm-script> [args...])");
  process.exitCode = 2;
}
