import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { createHostClient } from "@getpaseo/client/node";
import { z } from "zod";

/** The root of the installed Paseo CLI package, which also carries the daemon and its web build. */
export function installedCli(): string {
  return join(dirname(realpathSync(execFileSync("which", ["paseo"], { encoding: "utf8" }).trim())), "..");
}

const statusSchema = z.object({ listen: z.string() });

/**
 * A client of the local Paseo daemon, at the address `paseo daemon status` reports. The client comes
 * from package.json, not the installed Paseo: the desktop app keeps its copy in an archive Node cannot import.
 */
export async function connectToDaemon(): Promise<DaemonClient> {
  const status = statusSchema.parse(JSON.parse(execFileSync("paseo", ["daemon", "status", "--json"], { encoding: "utf8" })));
  // A daemon listening on every interface is reached on loopback.
  const address = status.listen.replace(/^(0\.0\.0\.0|\[::\]):/, "127.0.0.1:");
  const client = createHostClient(address, { clientId: "paseo-companion-scripts", connectTimeoutMs: 5_000, reconnect: { enabled: false } });
  await client.connect();
  return client;
}
