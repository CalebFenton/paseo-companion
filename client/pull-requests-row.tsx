import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl, type PluginSurfaceProps, type ProjectRef, useProjects } from "@getpaseo/plugin/client";
import { Icon, ProjectIcon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { errorMessage } from "../shared/format";
import type { PullRequestRow, PullRequestSectionId, PullRequestTone } from "../shared/pull-requests";
import type { PullRequestsStore } from "./pull-requests-store";
import { styles } from "./ui";

/** Lucide icons by section id. */
export const SECTION_ICONS: Record<PullRequestSectionId, string> = {
  respond: "MessageSquare",
  checks: "CircleX",
  stuck: "CircleAlert",
  rereview: "GitPullRequestArrow",
  review: "Eye",
  merge: "GitMerge",
  approved: "Check",
  optional: "CheckCheck",
  waiting: "Hourglass",
};

/** Theme color for a pull-request badge or footer segment tone. */
export function pullRequestToneColor(theme: PluginTheme, tone: PullRequestTone, muted: string): string {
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
      return muted;
  }
}

/** Paseo projects keyed by id, for rendering each pull request's project icon. */
export function useProjectsById(): ReadonlyMap<string, ProjectRef> {
  return new Map(useProjects().map((project) => [project.id, project]));
}

const APPROVAL_ICONS: Record<NonNullable<PullRequestRow["approval"]>, { icon: string; label: string }> = {
  approved: { icon: "CircleCheck", label: "Approved" },
  ready: { icon: "PartyPopper", label: "Approved and ready to merge" },
};

export interface RowProps extends Pick<PluginSurfaceProps, "theme"> {
  row: PullRequestRow;
  checkOut: PullRequestsStore["checkOut"];
  /** Paseo projects by id, for rendering each pull request's project icon. */
  projects: ReadonlyMap<string, ProjectRef>;
  /** Null where the surface cannot open workspaces; rows then open on GitHub and offer no check out. */
  openWorkspace: ((workspaceId: string) => void) | null;
  /** Phones and the sidebar: the check out button shows its icon alone. */
  compact: boolean;
}

/** The row's leading icons: the Paseo project icon when known, and the workspace marker when checked out. */
function RowIcons({
  theme,
  project,
  workspaceId,
}: Pick<RowProps, "theme"> & { project: ProjectRef | undefined; workspaceId: string | null }) {
  return (
    <>
      {project ? <ProjectIcon project={project} size={14} /> : null}
      {workspaceId ? (
        <View accessibilityLabel="In a Paseo workspace">
          <Icon name="FolderGit2" size={14} color={theme.colors.accent} />
        </View>
      ) : null}
    </>
  );
}

/**
 * A row a workspace holds is marked, opens the workspace, and its trailing icon the pull request
 * on GitHub. Others open on GitHub, and offer a new worktree where Paseo can check them out.
 */
export function RowCard({ row, theme, projects, openWorkspace, checkOut, compact }: RowProps) {
  const [checkingOut, setCheckingOut] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { workspaceId, projectId } = row;
  const project = projectId === null ? undefined : projects.get(projectId);
  const open = openWorkspace && workspaceId ? () => openWorkspace(workspaceId) : null;
  const openOnGitHub = () => void openExternalUrl(row.url).catch((error: unknown) => setFailure(errorMessage(error)));
  const target = openWorkspace ? row.checkOut : null;
  const startCheckOut = () => {
    if (checkingOut || !openWorkspace || !target) return;
    setCheckingOut(true);
    setFailure(null);
    checkOut(target)
      .then(openWorkspace, (error: unknown) => setFailure(errorMessage(error)))
      .finally(() => setCheckingOut(false));
  };
  const approval = row.approval && APPROVAL_ICONS[row.approval];
  const s = styles(theme);
  return (
    <View style={{ ...s.card, flexDirection: "row", alignItems: "center" }}>
      <Pressable
        accessibilityRole={open ? "button" : "link"}
        onPress={open ?? openOnGitHub}
        style={{ flex: 1, gap: 2, paddingVertical: 10, paddingHorizontal: 12 }}
      >
        <View style={s.label}>
          <RowIcons theme={theme} project={project} workspaceId={workspaceId} />
          <Text style={{ ...s.text, flexShrink: 1 }} numberOfLines={1}>
            {row.title}
          </Text>
          {approval ? (
            <View accessibilityLabel={approval.label}>
              <Icon name={approval.icon} size={14} color={theme.colors.statusSuccess} />
            </View>
          ) : null}
        </View>
        <Text style={s.muted} numberOfLines={1}>
          {row.subtitle}
        </Text>
        {failure ? <Text style={{ ...s.problem, fontSize: s.muted.fontSize }}>{failure}</Text> : null}
      </Pressable>
      {open ? (
        // An icon button: Paseo's ExternalLink is a text link, which adds an arrow of its own.
        <Pressable accessibilityRole="link" accessibilityLabel="Open on GitHub" onPress={openOnGitHub} style={{ padding: 12 }}>
          <Icon name="ExternalLink" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      ) : null}
      {!open && target ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Check out in a new worktree"
          disabled={checkingOut}
          onPress={startCheckOut}
          style={{ flexDirection: "row", alignItems: "center", gap: 4, padding: 12 }}
        >
          <Icon name="GitBranchPlus" size={14} color={theme.colors.foregroundMuted} />
          {compact ? null : <Text style={s.muted}>{checkingOut ? "Checking out…" : "Check out"}</Text>}
        </Pressable>
      ) : null}
    </View>
  );
}

/** Rows behind one expandable row, such as bots' updates; open while the filter narrows them. */
export function Fold({ title, rows, open, ...rowProps }: Omit<RowProps, "row"> & { title: string; rows: PullRequestRow[]; open: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const shown = open || expanded;
  const s = styles(rowProps.theme);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: shown }}
        onPress={() => setExpanded(!expanded)}
        style={{ ...s.label, paddingVertical: 6, paddingHorizontal: 12 }}
      >
        <Icon name={shown ? "ChevronDown" : "ChevronRight"} size={14} color={rowProps.theme.colors.foregroundMuted} />
        <Icon name="Bot" size={14} color={rowProps.theme.colors.foregroundMuted} />
        <Text style={s.muted}>{title}</Text>
      </Pressable>
      {shown ? rows.map((row) => <RowCard key={row.key} row={row} {...rowProps} />) : null}
    </>
  );
}
