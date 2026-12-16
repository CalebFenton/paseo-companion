import type { PluginTheme } from "@getpaseo/plugin";
import { type PluginPopoverProps, type PluginSidebarItemProps, useProjects } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { FunctionComponent } from "react";
import { Text, View } from "react-native";
import type { PullRequestGroup, PullRequestGroupId, PullRequestTone, PullRequestsView } from "../shared/pull-requests";
import type { Tone } from "../shared/tone";
import { type FooterRowSpec, FooterRows, FooterText, FooterValues, PeekButton } from "./footer";
import { readFailure, useLiveState } from "./live-store";
import { PULL_REQUESTS_SCREEN } from "./pull-requests";
import { RowCard, SECTION_ICONS } from "./pull-requests-row";
import type { PullRequestsStore } from "./pull-requests-store";
import { PopoverFrame, SectionHeading, styles } from "./ui";

/** Rows a popover shows per section before "+N more". */
const POPOVER_ROWS = 3;

const ALL_GROUPS: readonly PullRequestGroupId[] = ["mine", "theirs"];

const GROUP_ICONS: Record<PullRequestGroupId, FooterRowSpec["icon"]> = { mine: "GitPullRequest", theirs: "Eye" };

/** A badge tone as footer text: calm muted, the viewer's review to give in the foreground color, merge ready in green. */
function toned(theme: PluginTheme, tone: PullRequestTone): { tone: Tone; color?: string } {
  if (tone === "danger" || tone === "warning") return { tone };
  if (tone === "success") return { tone: "ok", color: theme.colors.statusSuccess };
  return tone === "info" ? { tone: "ok", color: theme.colors.foreground } : { tone: "ok" };
}

/** A group's segments with their section icons, then its note. */
function groupValues(theme: PluginTheme, group: PullRequestGroup) {
  const segments = group.segments.map(({ section, count, tone }) => {
    const style = toned(theme, tone);
    return {
      key: section,
      node: (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
          <Icon name={SECTION_ICONS[section]} size={12} color={style.color ?? theme.colors.foregroundMuted} />
          <FooterText theme={theme} {...style}>
            {String(count)}
          </FooterText>
        </View>
      ),
    };
  });
  const { note } = group;
  return [
    ...segments,
    ...(note
      ? [
          {
            key: "note",
            node: (
              <FooterText theme={theme} {...toned(theme, note.tone)}>
                {note.text}
              </FooterText>
            ),
          },
        ]
      : []),
  ];
}

/** The sections of the groups `ids`: heading with icon and count, their first rows, "+N more", then a way to the screen. */
function createPopover(store: PullRequestsStore, ids: readonly PullRequestGroupId[]) {
  return function PullRequestsPopover(props: PluginPopoverProps) {
    const { theme, layout } = props;
    const view = useLiveState(store).snapshot?.view ?? null;
    const projectList = useProjects();
    const projects = new Map(projectList.map((project) => [project.id, project]));
    const s = styles(theme);
    const wanted = new Set(
      (view?.groups ?? []).filter(({ id }) => ids.includes(id)).flatMap(({ segments }) => segments.map(({ section }) => section)),
    );
    const sections = (view?.sections ?? []).filter(({ id }) => wanted.has(id));
    const open = {
      label: "Open Pull requests",
      onPress: () => {
        props.close();
        props.openScreen({ screenId: PULL_REQUESTS_SCREEN, params: ids.length === 1 && ids[0] ? { group: ids[0] } : {} });
      },
    };
    return (
      <PopoverFrame theme={theme} layout={layout} header={null} open={open}>
        {sections.map(({ id, title, rows, folded }) => {
          const all = [...rows, ...(folded?.rows ?? [])];
          return (
            <View key={id} style={{ gap: 6 }}>
              <SectionHeading theme={theme} icon={SECTION_ICONS[id]}>{`${title} · ${all.length}`}</SectionHeading>
              {all.slice(0, POPOVER_ROWS).map((row) => (
                <RowCard key={row.key} row={row} theme={theme} projects={projects} checkOut={store.checkOut} openWorkspace={null} compact />
              ))}
              {all.length > POPOVER_ROWS ? <Text style={s.muted}>{`+${all.length - POPOVER_ROWS} more`}</Text> : null}
            </View>
          );
        })}
      </PopoverFrame>
    );
  };
}

/** The values of a row standing for `groups`, as one button opening their popover. */
function peek(item: PluginSidebarItemProps, groups: readonly PullRequestGroup[], Popover: FunctionComponent<PluginPopoverProps>) {
  return (
    <PeekButton detail={groups.map(({ detail }) => detail).join(" ")} onPress={() => item.openPopover(Popover)}>
      <FooterValues
        theme={item.theme}
        values={groups.flatMap((group) => groupValues(item.theme, group))}
        warning={groups.some(({ partial }) => partial !== null)}
      />
    </PeekButton>
  );
}

/** A single value, or none, for a row without groups: "all clear", "⚠ GitHub unavailable", nothing while loading. */
function single(theme: PluginTheme, view: PullRequestsView | null, failed: boolean): FooterRowSpec["trailing"] {
  if (view) return <FooterText theme={theme}>all clear</FooterText>;
  if (!failed) return null;
  return (
    <FooterText theme={theme} tone="danger">
      ⚠ GitHub unavailable
    </FooterText>
  );
}

/** Phones: one row, its line "7 mine · 21 to review". */
function compactTrailing(
  item: PluginSidebarItemProps,
  view: PullRequestsView,
  Popover: FunctionComponent<PluginPopoverProps>,
): FooterRowSpec["trailing"] {
  if (view.groups.length === 0) return single(item.theme, view, false);
  const line = view.compact.map(({ text, tone }, index) => (
    // oxlint-disable-next-line react/no-array-index-key -- the parts are a fixed line; " · " repeats
    <FooterText key={index} theme={item.theme} {...toned(item.theme, tone)}>
      {text}
    </FooterText>
  ));
  return (
    <PeekButton detail={view.groups.map(({ detail }) => detail).join(" ")} onPress={() => item.openPopover(Popover)}>
      <Text numberOfLines={1}>{line}</Text>
    </PeekButton>
  );
}

/**
 * The sidebar footer: My PRs and To review when both have pull requests needing the viewer, else
 * one Pull requests row; one row with a line of counts on phones. Rows open the screen at their
 * group, values a popover of its sections.
 */
export function createPullRequestsFooter(store: PullRequestsStore): FunctionComponent<PluginSidebarItemProps> {
  const screenId = PULL_REQUESTS_SCREEN;
  const popovers: Record<PullRequestGroupId, FunctionComponent<PluginPopoverProps>> = {
    mine: createPopover(store, ["mine"]),
    theirs: createPopover(store, ["theirs"]),
  };
  const Everything = createPopover(store, ALL_GROUPS);
  return function PullRequestsFooter(item: PluginSidebarItemProps) {
    const state = useLiveState(store);
    const view = state.snapshot?.view ?? null;
    const groups = view?.groups ?? [];
    const one = groups.length === 1 ? groups[0] : undefined;
    const base: Pick<FooterRowSpec, "id" | "icon" | "label"> = { id: "pull-requests", icon: "GitPullRequest", label: "Pull requests" };
    let rows: FooterRowSpec[];
    if (item.layout.compact && view) {
      rows = [{ ...base, open: { screenId, params: one ? { group: one.id } : {} }, trailing: compactTrailing(item, view, Everything) }];
    } else if (groups.length === 2) {
      rows = groups.map((group) => ({
        id: group.id,
        icon: GROUP_ICONS[group.id],
        label: group.label,
        open: { screenId, params: { group: group.id } },
        trailing: peek(item, [group], popovers[group.id]),
      }));
    } else if (one) {
      rows = [{ ...base, open: { screenId, params: { group: one.id } }, trailing: peek(item, [one], popovers[one.id]) }];
    } else rows = [{ ...base, open: { screenId }, trailing: single(item.theme, view, readFailure(state) !== null) }];
    return <FooterRows item={item} rows={rows} />;
  };
}
