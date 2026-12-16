import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createFeed } from "./server/feed";
import { createNotifier, pullRequestNotifications, systemNotifications, usageNotifications } from "./server/notifications";
import { createPullRequestsHandler } from "./server/pull-requests/handler";
import { createSystemMonitor } from "./server/system/monitor";
import { createUsageHandler } from "./server/usage/handler";
import { createUsageAgentTool, USAGE_TOOL_NAME } from "./server/usage/tool";
import { checkOutRpc, pullRequestsFeed, pullRequestsRpc } from "./shared/pull-requests";
import { type CompanionSettings, companionSettings, DEFAULT_COMPANION_SETTINGS } from "./shared/settings";
import { systemFeed } from "./shared/system";
import { usageFeed, usageRpc } from "./shared/usage";

/** The usage and pull-request views recompute this often; each read behind them is reused until older than its own limit. */
const RECOMPUTE_MS = 60_000;

export default function contribute(server: PluginServerContext) {
  let settings: CompanionSettings = DEFAULT_COMPANION_SETTINGS;
  const settingsHandle = server.registerSettings(companionSettings);
  const applySettings = (state: Awaited<ReturnType<typeof settingsHandle.read>>) => {
    if (state.status === "ready") settings = state.values;
  };
  const settingsReady = settingsHandle.read().then(applySettings, (error: unknown) => {
    console.error("Reading companion settings failed", error);
  });
  const stopSettings = settingsHandle.subscribe(applySettings);
  const notifier = createNotifier(server.notifications, (category) => settings.notifications[category], settingsReady);

  // Each read that settles publishes, so a forced refresh or a turn's reread reaches every subscriber.
  const usage = createUsageHandler(
    () => usageUpdates.publish(),
    (view, now) => notifier.notify("usage", usageNotifications(view, now)),
  );
  const usageUpdates = createFeed("usage.feed", usage.view);
  server.handle(usageFeed, usageUpdates.handle);
  server.handle(usageRpc, usage.view);
  // A turn is what spends quota.
  server.addHook("agent.turn.after", async ({ agent }, { paseo }) => usage.afterTurn(agent.provider, paseo));
  const usageTool = createUsageAgentTool(async (paseo) => usage.view({ agents: [] }, { paseo }));
  server.addHook("agent.open.before", async ({ request }) => {
    await settingsReady;
    if (!settings.usageAgentTool || !request.capabilities.tools || request.capabilities.disabledTools.includes(USAGE_TOOL_NAME)) {
      return request;
    }
    return { ...request, tools: [...request.tools, usageTool] };
  });

  const pullRequests = createPullRequestsHandler(
    () => pullRequestUpdates.publish(),
    (view) => notifier.notify("pullRequests", pullRequestNotifications(view)),
  );
  const pullRequestUpdates = createFeed("pull-requests.feed", async (_input, context) => pullRequests.view({}, context));
  server.handle(pullRequestsFeed, pullRequestUpdates.handle);
  server.handle(pullRequestsRpc, pullRequests.view);
  server.handle(checkOutRpc, pullRequests.checkOut);

  const system = createSystemMonitor(
    () => systemUpdates.publish(),
    (host, list) => notifier.notify("system", systemNotifications(host, list)),
  );
  const systemUpdates = createFeed("system.feed", system.view);
  server.handle(systemFeed, systemUpdates.handle);

  const recompute = setInterval(() => {
    usageUpdates.publish();
    pullRequestUpdates.publish();
  }, RECOMPUTE_MS);
  return async () => {
    clearInterval(recompute);
    system.stop();
    await stopSettings();
  };
}
