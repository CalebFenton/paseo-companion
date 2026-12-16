import type { PluginClientContext, PluginSidebarItemProps, PluginSurfaceProps } from "@getpaseo/plugin/client";
import type { FunctionComponent } from "react";
import { createPullRequestBadge, createPullRequestsPage, createPullRequestsSidebar } from "./client/pull-requests";
import { createPullRequestsFooter } from "./client/pull-requests-footer";
import { syncPullRequestHeaderButtons } from "./client/pull-requests-header";
import { createPullRequestsStore } from "./client/pull-requests-store";
import { createSystemPage } from "./client/system";
import { createSystemFooter } from "./client/system-footer";
import { createSystemStore } from "./client/system-store";
import { createUsagePage } from "./client/usage";
import { createUsageFooter } from "./client/usage-footer";
import { createUsagePill } from "./client/usage-pill";
import { CompanionSettings } from "./client/settings";
import { createUsageStore } from "./client/usage-store";
import { PULL_REQUESTS_SCREEN } from "./shared/pull-requests";
import { SYSTEM_SCREEN } from "./shared/system";
import { USAGE_SCREEN } from "./shared/usage";

/**
 * A screen, the sidebar footer item whose rows open it and show the feature's status, and an
 * action that opens it from the Command Center or keys the user binds.
 */
interface Feature {
  id: string;
  /** The opening action's id; Settings saves the user's keys under it, so it never changes. */
  action: string;
  title: string;
  icon: string;
  Page: FunctionComponent<PluginSurfaceProps>;
  Footer: FunctionComponent<PluginSidebarItemProps>;
}

function registerFeatures(client: PluginClientContext, features: readonly Feature[]) {
  return features.flatMap((feature) => [
    client.addScreen({ id: feature.id, title: feature.title, Component: feature.Page }),
    client.addSidebarFooterItem({ id: feature.id, title: feature.title, Component: feature.Footer }),
    client.addAction({
      id: feature.action,
      title: `Open ${feature.title}`,
      icon: feature.icon,
      context: "global",
      run: (context) => context.openScreen({ screenId: feature.id }),
    }),
    client.addCommandCenterItem({ id: `open-${feature.id}`, action: feature.action }),
  ]);
}

export default function contribute(client: PluginClientContext) {
  const usage = createUsageStore(client);
  const pullRequests = createPullRequestsStore(client);
  const system = createSystemStore(client);
  const removals = [
    ...registerFeatures(client, [
      {
        id: PULL_REQUESTS_SCREEN,
        action: "open.pulls",
        title: "Pull requests",
        icon: "GitPullRequest",
        Page: createPullRequestsPage(pullRequests),
        Footer: createPullRequestsFooter(pullRequests),
      },
      {
        id: USAGE_SCREEN,
        action: "open.usage",
        title: "Usage",
        icon: "Gauge",
        Page: createUsagePage(usage),
        Footer: createUsageFooter(usage),
      },
      {
        id: SYSTEM_SCREEN,
        action: "open.system",
        title: "System",
        icon: "Activity",
        Page: createSystemPage(system),
        Footer: createSystemFooter(system),
      },
    ]),
    client.addComposerPillItem({ id: "usage", title: "Usage", Component: createUsagePill(usage) }),
    client.addSettingsScreen({ id: USAGE_SCREEN, title: "Companion", icon: "Gauge", Component: CompanionSettings }),
    client.addWorkspaceRowBadgeItem({
      id: "pull-request",
      title: "Pull request",
      icon: "GitPullRequest",
      Component: createPullRequestBadge(pullRequests),
    }),
    client.addSidebarView({
      id: PULL_REQUESTS_SCREEN,
      title: "Pull requests",
      description: "What needs your reply, review, or merge",
      Component: createPullRequestsSidebar(pullRequests),
    }),
    client.addAction({
      id: "toggle.pulls.sidebar",
      title: "Toggle Pull requests sidebar",
      icon: "GitPullRequest",
      context: "global",
      run: async () => client.sidebarView.toggle(PULL_REQUESTS_SCREEN),
    }),
    client.addCommandCenterItem({
      id: "toggle-pull-requests-sidebar",
      action: "toggle.pulls.sidebar",
      keywords: ["pull", "requests", "pr", "sidebar", "review"],
    }),
    syncPullRequestHeaderButtons(client, pullRequests),
  ];
  return async () => {
    const removed = removals.map(async (remove) => {
      await remove();
    });
    usage.dispose();
    pullRequests.dispose();
    system.dispose();
    await Promise.all(removed);
  };
}
