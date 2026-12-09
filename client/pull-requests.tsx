import {
  type PluginScreenProps,
  type PluginSidebarItemProps,
  type PluginSidebarViewProps,
  type PluginSurfaceProps,
  type PluginWorkspaceRowBadgeItemProps,
  useWorkspaces,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import { type FunctionComponent, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { type LayoutChangeEvent, Pressable, type ScrollView as NativeScrollView, Text, View } from "react-native";
import type { PullRequestRow, PullRequestSectionId, PullRequestsView } from "../shared/pull-requests";
import { createPullRequestsFooterItem } from "./pull-requests-footer";
import { readFailure, useLiveState } from "./live-store";
import { Fold, RowCard, type RowProps, SECTION_ICONS } from "./pull-requests-row";
import type { PullRequestsStore } from "./pull-requests-store";
import { ReadStatus, SectionHeading, styles, type Themed } from "./ui";

export const PULL_REQUESTS_SCREEN = "pull-requests";

/** Narrows the page to rows whose title, subtitle, or repository holds every word typed. */
function FilterBar({ theme, value, onChange }: Pick<PluginSurfaceProps, "theme"> & { value: string; onChange: (value: string) => void }) {
  const [focused, setFocused] = useState(false);
  const s = styles(theme);
  return (
    <View style={{ ...s.label, ...s.card, borderColor: focused ? theme.colors.accent : theme.colors.border, paddingHorizontal: 10 }}>
      <Icon name="Search" size={14} color={theme.colors.foregroundMuted} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder="Filter by title, repository, author, or number"
        placeholderTextColor={theme.colors.foregroundMuted}
        accessibilityLabel="Filter pull requests"
        autoCapitalize="none"
        autoCorrect={false}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        // The bar's border shows focus; a browser's ring would draw a second box inside it.
        style={{ ...s.text, flex: 1, paddingVertical: 8, outlineWidth: 0 }}
      />
      {value ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Clear the filter" onPress={() => onChange("")} hitSlop={8}>
          <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** The sections' rows, and folded rows, holding every word typed; sections with none are dropped. */
function matchingSections(sections: PullRequestsView["sections"], words: readonly string[]) {
  const matches = (row: PullRequestRow) => {
    const text = `${row.title} ${row.subtitle} ${row.repository}`.toLowerCase();
    return words.every((word) => text.includes(word));
  };
  return sections.flatMap((section) => {
    const rows = section.rows.filter(matches);
    const folded = section.folded?.rows.filter(matches) ?? [];
    const total = section.rows.length + (section.folded?.rows.length ?? 0);
    return rows.length + folded.length > 0 ? [{ ...section, rows, foldedRows: folded, shown: rows.length + folded.length, total }] : [];
  });
}

/** The read's age, its summary, and the problems of a read GitHub only partly answered. */
function ListStatus({ theme, state, onRefresh }: Themed & { state: ReturnType<PullRequestsStore["getState"]>; onRefresh: () => void }) {
  const view = state.snapshot?.view ?? null;
  const failure = readFailure(state);
  const s = styles(theme);
  return (
    <>
      <ReadStatus
        theme={theme}
        label="Refresh pull requests"
        refreshing={state.refreshing}
        fetchedAt={state.snapshot?.fetchedAt ?? null}
        onRefresh={onRefresh}
        problems={failure === null ? [] : [failure]}
      >
        <Text style={{ ...s.muted, flexShrink: 1 }}>{view?.summary ?? (failure ? "" : "Asking GitHub…")}</Text>
      </ReadStatus>
      {failure === null && view?.error ? (
        <View style={{ gap: 2 }}>
          <Text style={s.problem}>{view.error.message}</Text>
          <Text style={s.muted}>{view.error.detail}</Text>
        </View>
      ) : null}
    </>
  );
}

type MatchedSection = ReturnType<typeof matchingSections>[number];

/** Where each section starts in the list, by id, for scrolling to a group. */
type OnSectionLayout = (id: PullRequestSectionId, y: number) => void;

function SectionCard({
  section: { id, title, rows, folded, foldedRows, shown, total },
  filtered,
  onSectionLayout,
  ...rowProps
}: Omit<RowProps, "row"> & { section: MatchedSection; filtered: boolean; onSectionLayout?: OnSectionLayout | undefined }) {
  return (
    <View style={{ gap: 6 }} onLayout={(event: LayoutChangeEvent) => onSectionLayout?.(id, event.nativeEvent.layout.y)}>
      <SectionHeading theme={rowProps.theme} icon={SECTION_ICONS[id]}>
        {`${title} · ${shown === total ? total : `${shown} of ${total}`}`}
      </SectionHeading>
      {rows.map((row) => (
        <RowCard key={row.key} row={row} {...rowProps} />
      ))}
      {folded && foldedRows.length > 0 ? <Fold title={folded.title} rows={foldedRows} open={filtered} {...rowProps} /> : null}
    </View>
  );
}

interface ListProps extends Pick<PluginSurfaceProps, "theme"> {
  store: PullRequestsStore;
  openWorkspace: RowProps["openWorkspace"];
  compact: boolean;
  onSectionLayout?: OnSectionLayout;
}

/** The daemon's pull request view: the read's age and problems, then its sections, filtered as typed. */
function PullRequestsList({ store, theme, openWorkspace, compact, onSectionLayout }: ListProps) {
  const state = useLiveState(store);
  const [filter, setFilter] = useState("");
  const view = state.snapshot?.view ?? null;
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const sections = matchingSections(view?.sections ?? [], words);
  const rowProps = { theme, openWorkspace, checkOut: store.checkOut, compact };
  return (
    <>
      <ListStatus theme={theme} state={state} onRefresh={() => store.refresh()} />
      {view !== null && view.sections.length > 0 ? <FilterBar theme={theme} value={filter} onChange={setFilter} /> : null}
      {words.length > 0 && sections.length === 0 ? <Text style={styles(theme).muted}>No pull requests match.</Text> : null}
      {sections.map((section) => (
        <SectionCard key={section.id} section={section} filtered={words.length > 0} onSectionLayout={onSectionLayout} {...rowProps} />
      ))}
    </>
  );
}

/**
 * Scrolls to the first section of the group the screen was opened with, `{ group: "mine" }`, once
 * that section is laid out, and once per group, so later reads do not move the list under the reader.
 */
function useScrollToGroup(store: PullRequestsStore, group: string | undefined, top: number) {
  const scroll = useRef<NativeScrollView>(null);
  const scrolledTo = useRef<string | undefined>(undefined);
  const [offsets, setOffsets] = useState<ReadonlyMap<PullRequestSectionId, number>>(new Map());
  const view = useLiveState(store).snapshot?.view ?? null;
  const first = view?.groups.find(({ id }) => id === group)?.segments[0]?.section;
  const y = first === undefined ? undefined : offsets.get(first);
  useEffect(() => {
    if (y === undefined || scrolledTo.current === group) return;
    scrolledTo.current = group;
    scroll.current?.scrollTo({ y: y + top, animated: true });
  }, [y, group, top]);
  const onSectionLayout: OnSectionLayout = (id, at) => setOffsets((known) => (known.get(id) === at ? known : new Map(known).set(id, at)));
  return { scroll, onSectionLayout };
}

export function createPullRequestsPage(store: PullRequestsStore) {
  return function PullRequestsPage({ theme, layout, navigation, params }: PluginSurfaceProps & Partial<Pick<PluginScreenProps, "params">>) {
    const padding = layout.compact ? 16 : 24;
    const { scroll, onSectionLayout } = useScrollToGroup(store, params?.["group"], padding);
    return (
      <ScrollView ref={scroll} style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding }}>
        <View style={{ width: "100%", maxWidth: 720, alignSelf: "center", gap: 16 }}>
          <PullRequestsList
            store={store}
            theme={theme}
            compact={layout.compact}
            openWorkspace={navigation ? (workspaceId) => navigation.openWorkspace({ workspaceId }) : null}
            onSectionLayout={onSectionLayout}
          />
        </View>
      </ScrollView>
    );
  };
}

/**
 * The same list in place of the sidebar's workspaces. Sidebar navigation takes Paseo's workspace
 * references, so a workspace just checked out opens once Paseo lists it.
 */
export function createPullRequestsSidebar(store: PullRequestsStore) {
  return function PullRequestsSidebar(props: PluginSidebarViewProps) {
    const workspaces = useWorkspaces();
    const [pending, setPending] = useState<string | null>(null);
    const arrived = pending === null ? undefined : workspaces.find(({ id }) => id === pending);
    const navigateTo = (workspace: NonNullable<typeof arrived>) => {
      props.navigation.openWorkspace(workspace);
      if (props.layout.compact) props.dismiss();
    };
    // Reads the latest navigation and layout without making them reasons to run the effect again.
    const openArrived = useEffectEvent(navigateTo);
    useEffect(() => {
      if (!arrived) return;
      setPending(null);
      openArrived(arrived);
    }, [arrived]);
    const openOrWait = (workspaceId: string) => {
      const existing = workspaces.find(({ id }) => id === workspaceId);
      if (existing) navigateTo(existing);
      else setPending(workspaceId);
    };
    return (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 12 }}>
        <PullRequestsList store={store} theme={props.theme} compact openWorkspace={openOrWait} />
      </ScrollView>
    );
  };
}

/**
 * A workspace's pull request on its sidebar row: its section's icon and what it needs, "reply",
 * "merge", "waiting 3d"; nothing without one.
 */
export function createPullRequestBadge(store: PullRequestsStore) {
  return function PullRequestBadge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
    const badge = useSyncExternalStore(store.subscribe, () => store.getState().snapshot?.view?.badges[workspaceId] ?? null);
    if (!badge) return null;
    return (
      <WorkspaceRowBadge icon={SECTION_ICONS[badge.section]} label={badge.label} tone={badge.tone} accessibilityLabel={badge.detail} />
    );
  };
}

/** The sidebar footer item: the pull requests needing the viewer, by group. */
export function createPullRequestsFooter(store: PullRequestsStore): FunctionComponent<PluginSidebarItemProps> {
  return createPullRequestsFooterItem(store, PULL_REQUESTS_SCREEN);
}
