import type { PaseoApi } from "@getpaseo/client";
import { type AgentToolDefinition, defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { countdown, joinParts } from "../../shared/format";
import { type AccountView, limitText, type UsageView } from "../../shared/usage";

export const USAGE_TOOL_NAME = "account_usage";

function formatAccountLine(account: AccountView, index: number, now: number): string {
  const weekly = account.windows.find((window) => window.id === account.fullestWeekly);
  const parts: (string | null)[] = [];
  if (account.problem !== null) parts.push(`problem: ${account.problem}`);
  if (account.accent) parts.push("USE FIRST");
  if (account.redeem) parts.push("REDEEM RESET");
  const limits = account.windows.filter((window) => window.weekly || window.stopsNow);
  if (limits.length > 0) {
    parts.push(...limits.map((window) => `${limitText(window)} (${window.tone})`));
  } else if (account.balances[0]) {
    parts.push(account.balances[0].text);
  }
  if (weekly?.resetsAt !== null && weekly?.resetsAt !== undefined) {
    parts.push(`resets ${countdown(weekly.resetsAt - now, { largest: true })}`);
  }
  if (account.resets.length > 0) {
    parts.push(`banked: ${account.resets.map((reset) => `${reset.count} ${reset.scope} (${reset.usable} usable)`).join(", ")}`);
  }
  const profiles = account.profiles.length > 0 ? ` [${account.profiles.join(", ")}]` : "";
  return `${index + 1}. ${account.title}${profiles}: ${joinParts(parts)}`;
}

/** Dense plain-text summary of accounts in ranked use order for agent sessions. */
export function formatUsageForAgent(view: UsageView, now: number, vendor?: string): string {
  const query = vendor?.trim().toLowerCase();
  const accounts = query
    ? view.accounts.filter((account) => `${account.vendor} ${account.provider} ${account.label}`.toLowerCase().includes(query))
    : view.accounts;
  const lines =
    accounts.length > 0
      ? accounts.map((account, index) => formatAccountLine(account, index, now))
      : [query ? `No accounts matching "${vendor}".` : "No accounts found."];
  if (view.errors.length > 0) {
    lines.push(`Errors: ${view.errors.map((error) => `${error.source}: ${error.message}`).join("; ")}`);
  }
  return lines.join("\n");
}

/**
 * One compact read-only tool exposing ranked account quota usage to agent sessions. Kept tiny in
 * name, description, and schema so it adds minimal prompt tokens per session.
 */
export function createUsageAgentTool(getView: (paseo: PaseoApi) => Promise<UsageView>): AgentToolDefinition {
  return defineAgentTool({
    name: USAGE_TOOL_NAME,
    title: "Account usage",
    description: "Ranked AI account quota usage, best account to use first.",
    input: z.object({ vendor: z.string().optional() }),
    execute: async ({ vendor }, { paseo }) => ({
      text: formatUsageForAgent(await getView(paseo), Date.now(), vendor),
    }),
  });
}
