import type { PluginTheme } from "@getpaseo/plugin";
import {
  openExternalUrl,
  type PluginButton,
  type PluginButtonContentProps,
  type PluginButtonIconProps,
  type PluginButtonRegistration,
  type PluginClientContext,
  useProjects,
} from "@getpaseo/plugin/client";
import { Icon, ProjectIcon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { errorMessage } from "../shared/format";
import type { PullRequestBadge, PullRequestRow, PullRequestTone, PullRequestsView } from "../shared/pull-requests";
import { useLiveState } from "./live-store";
import { PULL_REQUESTS_SCREEN } from "./pull-requests";
import { SECTION_ICONS } from "./pull-requests-row";
import type { PullRequestsStore } from "./pull-requests-store";
import { PopoverFrame, styles } from "./ui";

const HEADER_BUTTON_ID = "pull-request";

function badgeColor(theme: PluginTheme, tone: PullRequestTone, fallback: string): string {
  switch (tone) {
    case "danger":
      return theme.colors.statusDanger;
    case "warning":
      return theme.colors.statusWarning;
    case "success":
      return theme.colors.statusSuccess;
    case "info":
      return theme.colors.foreground;
    case "muted":
      return fallback;
  }
}

function findWorkspaceRow(view: PullRequestsView | null, workspaceId: string): PullRequestRow | null {
  if (!view) return null;
  for (const section of view.sections) {
    for (const row of section.rows) if (row.workspaceId === workspaceId) return row;
    for (const row of section.folded?.rows ?? []) if (row.workspaceId === workspaceId) return row;
  }
  return null;
}

function createWorkspacePopover(client: PluginClientContext, store: PullRequestsStore) {
  return function WorkspacePullRequestPopover(props: PluginButtonContentProps) {
    const { theme, layout, workspaceId } = props;
    const view = useLiveState(store).snapshot?.view ?? null;
    const projectList = useProjects();
    const [failure, setFailure] = useState<string | null>(null);
    const badge = view?.badges[workspaceId] ?? null;
    const row = findWorkspaceRow(view, workspaceId);
    const s = styles(theme);
    if (!badge || !row) return null;
    const project = row.projectId === null ? undefined : projectList.find((item) => item.id === row.projectId);
    const openOnGitHub = () => void openExternalUrl(row.url).catch((error: unknown) => setFailure(errorMessage(error)));
    const header = (
      <View style={s.row}>
        <View style={{ ...s.label, flexShrink: 1 }}>
          {project ? <ProjectIcon project={project} size={14} /> : null}
          <Icon name={SECTION_ICONS[badge.section]} size={14} color={badgeColor(theme, badge.tone, theme.colors.foregroundMuted)} />
          <Text style={{ ...s.strong, flexShrink: 1 }} numberOfLines={1}>
            {badge.label}
          </Text>
        </View>
        <Text style={s.muted} numberOfLines={1}>
          {row.repository}
        </Text>
      </View>
    );
    return (
      <PopoverFrame
        theme={theme}
        layout={layout}
        header={header}
        open={{
          label: "Open Pull requests",
          onPress: () => {
            props.close();
            client.openScreen({ screenId: PULL_REQUESTS_SCREEN });
          },
        }}
      >
        <View style={{ gap: 6 }}>
          <Text style={s.strong}>{row.title}</Text>
          <Text style={s.muted}>{row.subtitle}</Text>
          {failure ? <Text style={s.problem}>{failure}</Text> : null}
          <Pressable
            accessibilityRole="link"
            onPress={openOnGitHub}
            style={{ ...s.label, ...s.card, paddingVertical: 8, paddingHorizontal: 10, alignSelf: "flex-start" }}
          >
            <Icon name="ExternalLink" size={14} color={theme.colors.foreground} />
            <Text style={s.text}>Open on GitHub</Text>
          </Pressable>
        </View>
      </PopoverFrame>
    );
  };
}

function headerIcon(badge: PullRequestBadge) {
  return function PullRequestHeaderIcon({ theme, size, color }: PluginButtonIconProps) {
    return <Icon name={SECTION_ICONS[badge.section]} size={size} color={badgeColor(theme, badge.tone, color)} />;
  };
}

/**
 * Keeps one workspace header button per workspace holding an open pull request, updated in place
 * from the pull-request subscription and removed once the pull request closes.
 */
export function syncPullRequestHeaderButtons(client: PluginClientContext, store: PullRequestsStore): () => void {
  const Popover = createWorkspacePopover(client, store);
  const active = new Map<string, { signature: string; registration: PluginButtonRegistration }>();

  const sync = () => {
    const badges = store.getState().snapshot?.view?.badges ?? {};
    const keep = new Set(Object.keys(badges));
    for (const [workspaceId, entry] of active) {
      if (keep.has(workspaceId)) continue;
      entry.registration.remove();
      active.delete(workspaceId);
    }
    for (const [workspaceId, badge] of Object.entries(badges)) {
      const signature = `${badge.section}|${badge.tone}|${badge.label}|${badge.detail}`;
      const existing = active.get(workspaceId);
      if (existing?.signature === signature) continue;
      const button: PluginButton = {
        title: badge.detail,
        label: badge.label,
        icon: headerIcon(badge),
        behavior: { kind: "popover", Content: Popover },
      };
      if (existing) {
        existing.registration.update(button);
        existing.signature = signature;
      } else {
        active.set(workspaceId, {
          signature,
          registration: client.addHeaderButton({ id: HEADER_BUTTON_ID, workspaceId, button }),
        });
      }
    }
  };

  sync();
  const unsubscribe = store.subscribe(sync);
  return () => {
    unsubscribe();
    for (const entry of active.values()) entry.registration.remove();
    active.clear();
  };
}
