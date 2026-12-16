import { type Dirent, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { DAY_MS } from "../../shared/format";
import { agentDbPath, type OmpLocation } from "./omp";

interface ProviderSpend {
  costUsd: number;
  tokens: number;
}

/** Rolling 7-day spend by omp provider id. */
export type ProfileSpend = Record<string, ProviderSpend>;

const SPEND_WINDOW_MS = 7 * DAY_MS;

const sessionMessageSchema = z.object({
  type: z.literal("message"),
  timestamp: z.string(),
  message: z.object({
    role: z.literal("assistant"),
    provider: z.string().min(1),
    usage: z.object({
      totalTokens: z.number().nonnegative().optional(),
      cost: z.object({ total: z.number().nonnegative().optional() }).optional(),
    }),
  }),
});

const apiKeyCheckSchema = z.object({
  accountsWithoutUsage: z.array(z.object({ type: z.unknown().optional() }).catch({})),
});

export interface SpendEntry {
  at: number;
  provider: string;
  costUsd: number;
  tokens: number;
}

const MAX_CACHED_SESSION_FILES = 500;
const sessionFileCache = new Map<string, { stamp: string; entries: SpendEntry[] }>();

/** Assistant-message spend entries parsed from one omp session JSONL file. */
export function parseSessionEntries(content: string): SpendEntry[] {
  const entries: SpendEntry[] = [];
  for (const line of content.split("\n")) {
    if (!line.includes('"usage"')) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const row = sessionMessageSchema.safeParse(parsed);
    if (!row.success) continue;
    const at = Date.parse(row.data.timestamp);
    if (!Number.isFinite(at)) continue;
    const costUsd = row.data.message.usage.cost?.total ?? 0;
    const tokens = row.data.message.usage.totalTokens ?? 0;
    if (costUsd <= 0 && tokens <= 0) continue;
    entries.push({ at, provider: row.data.message.provider, costUsd, tokens });
  }
  return entries;
}

interface SessionFile {
  path: string;
  stamp: string;
}

function statRecentJsonl(filePath: string, name: string, sinceMs: number): SessionFile | null {
  if (!name.endsWith(".jsonl") || name === "changes.jsonl") return null;
  try {
    const stat = statSync(filePath);
    return stat.mtimeMs >= sinceMs ? { path: filePath, stamp: `${stat.mtimeMs}:${stat.size}` } : null;
  } catch {
    return null;
  }
}

function readEntriesSafe(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function listRecentSessionFiles(dir: string, sinceMs: number): SessionFile[] {
  const files: SessionFile[] = [];
  const collect = (parent: string, entry: Dirent) => {
    if (!entry.isFile()) return;
    const found = statRecentJsonl(join(parent, entry.name), entry.name, sinceMs);
    if (found) files.push(found);
  };
  for (const entry of readEntriesSafe(dir)) {
    collect(dir, entry);
    if (!entry.isDirectory()) continue;
    const sub = join(dir, entry.name);
    for (const child of readEntriesSafe(sub)) collect(sub, child);
  }
  return files;
}

function cachedEntries(path: string, stamp: string): SpendEntry[] | null {
  const cached = sessionFileCache.get(path);
  if (cached?.stamp === stamp) return cached.entries;
  let entries: SpendEntry[];
  try {
    entries = parseSessionEntries(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
  sessionFileCache.delete(path);
  sessionFileCache.set(path, { stamp, entries });
  if (sessionFileCache.size > MAX_CACHED_SESSION_FILES) {
    const oldest = sessionFileCache.keys().next().value;
    if (oldest !== undefined) sessionFileCache.delete(oldest);
  }
  return entries;
}

/**
 * Rolling 7-day spend per omp provider from a profile's local session transcripts. Files older than
 * the window are skipped by mtime, and parsed entries are cached by `(mtime, size)`.
 */
export function readProfileSpend(profile: string, now: number, location: OmpLocation = {}): ProfileSpend {
  const sinceMs = now - SPEND_WINDOW_MS;
  const dir = join(dirname(agentDbPath(profile, location)), "sessions");
  const spend: ProfileSpend = {};
  for (const { path, stamp } of listRecentSessionFiles(dir, sinceMs)) {
    const entries = cachedEntries(path, stamp);
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.at < sinceMs) continue;
      const bucket = spend[entry.provider] ?? { costUsd: 0, tokens: 0 };
      bucket.costUsd += entry.costUsd;
      bucket.tokens += entry.tokens;
      spend[entry.provider] = bucket;
    }
  }
  return spend;
}

/** Whether an `omp usage --json` output contains any API-key credentials without vendor reports. */
export function hasApiKeyLogins(usage: unknown): boolean {
  const parsed = apiKeyCheckSchema.safeParse(usage);
  return parsed.success && parsed.data.accountsWithoutUsage.some((entry) => entry.type === "api_key");
}
