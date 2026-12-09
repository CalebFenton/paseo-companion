import type { PluginClientContext, PluginSidebarItemProps, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SidebarRow, SidebarSeparator } from "@getpaseo/plugin/client/ui";
import type { FunctionComponent } from "react";
import { syncComposerPills } from "./client/pills";
import {
  createPullRequestBadge,
  createPullRequestsPage,
  createPullRequestsSidebar,
  createPullRequestsTrailing,
  PULL_REQUESTS_SCREEN,
} from "./client/pull-requests";
import { createPullRequestsStore } from "./client/pull-requests-store";
import { createSystemPage, createSystemTrailing, SYSTEM_SCREEN } from "./client/system";
import { createSystemStore } from "./client/system-store";
import type { Themed } from "./client/ui";
import { createUsagePage, createUsageTrailing, USAGE_SCREEN } from "./client/usage";
import { UsageSettings } from "./client/usage-settings";
import { createUsageStore } from "./client/usage-store";

/**
 * A screen, the sidebar footer row that opens it with the feature's status in the row's trailing
 * slot, and an action that opens it from the Command Center or keys the user binds.
 */
interface Feature {
  id: string;
  /** The opening action's id; Settings saves the user's keys under it, so it never changes. */
  action: string;
  title: string;
  icon: string;
  Page: FunctionComponent<PluginSurfaceProps>;
  Trailing: FunctionComponent<Themed>;
}

function footerRow({ id, icon, Trailing }: Feature): FunctionComponent<PluginSidebarItemProps> {
  return function FooterRow(props) {
    return (
      <>
        <SidebarSeparator />
        <SidebarRow
          icon={icon}
          active={props.currentScreen?.screenId === id}
          onPress={() => props.openScreen({ screenId: id })}
          trailing={<Trailing theme={props.theme} />}
        />
      </>
    );
  };
}

export default function contribute(client: PluginClientContext) {
  const usage = createUsageStore(client);
  const pullRequests = createPullRequestsStore(client);
  const system = createSystemStore(client);
  const stopPills = syncComposerPills(client, usage);
  const features: Feature[] = [
    {
      id: PULL_REQUESTS_SCREEN,
      action: "open.pulls",
      title: "Pull requests",
      icon: "GitPullRequest",
      Page: createPullRequestsPage(pullRequests),
      Trailing: createPullRequestsTrailing(pullRequests),
    },
    {
      id: USAGE_SCREEN,
      action: "open.usage",
      title: "Usage",
      icon: "Gauge",
      Page: createUsagePage(usage),
      Trailing: createUsageTrailing(usage),
    },
    {
      id: SYSTEM_SCREEN,
      action: "open.system",
      title: "System",
      icon: "Activity",
      Page: createSystemPage(system),
      Trailing: createSystemTrailing(system),
    },
  ];
  // Apps before 0.20 have no actions; phone apps lag the daemon, and there the sidebar rows alone open the screens.
  const hasActions = "addAction" in client;
  const removals = features.flatMap((feature) => [
    client.addScreen({ id: feature.id, title: feature.title, Component: feature.Page }),
    client.addSidebarFooterItem({ id: feature.id, title: feature.title, Component: footerRow(feature) }),
    ...(hasActions
      ? [
          client.addAction({
            id: feature.action,
            title: `Open ${feature.title}`,
            icon: feature.icon,
            context: "global",
            run: (context) => context.openScreen({ screenId: feature.id }),
          }),
          client.addCommandCenterItem({ id: `open-${feature.id}`, action: feature.action }),
        ]
      : []),
  ]);
  removals.push(
    client.addSettingsScreen({ id: USAGE_SCREEN, title: "Usage", icon: "Gauge", Component: UsageSettings }),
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
  );
  return async () => {
    const removed = removals.map(async (remove) => {
      await remove();
    });
    stopPills();
    usage.dispose();
    pullRequests.dispose();
    system.dispose();
    await Promise.all(removed);
  };
}
