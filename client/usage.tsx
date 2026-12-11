import type { PluginHostProps, PluginSurfaceProps } from "@getpaseo/plugin/client";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { useLiveState } from "./live-store";
import { Page, PopoverFrame, type PopoverLink, ReadStatus, styles, type Themed } from "./ui";
import { AccountRow } from "./usage-row";
import { listProblems, type UsageStore } from "./usage-store";

export const USAGE_SCREEN = "usage";

/** `children` beside one refresh for everything, then read failures. */
function UsageStatus({ store, theme, children }: Themed & { store: UsageStore; children: ReactNode }) {
  const state = useLiveState(store);
  return (
    <ReadStatus
      theme={theme}
      label="Refresh usage"
      refreshing={state.refreshing}
      fetchedAt={state.snapshot?.fetchedAt ?? null}
      onRefresh={() => store.refresh()}
      problems={listProblems(state)}
    >
      {children}
    </ReadStatus>
  );
}

/** A usage popover, the pill's or the footer's: `UsageStatus` pinned above `children`. */
export function UsagePopoverFrame({
  store,
  theme,
  layout,
  open,
  children,
}: PluginHostProps & { store: UsageStore; open: PopoverLink | null; children: ReactNode }) {
  const header = (
    <UsageStatus store={store} theme={theme}>
      <Text style={styles(theme).strong}>Usage</Text>
    </UsageStatus>
  );
  return (
    <PopoverFrame theme={theme} layout={layout} header={header} open={open}>
      {children}
    </PopoverFrame>
  );
}

/** What the row's symbols mean, once, above the list. */
const LEGEND =
  "Logo: vendor. Bar: weekly limit used · paler: where it ends at this pace · │ now in the week. ↓ resets unused soon · ↑ runs out early · ⟲ banked resets";

/** Every account in the order to use them, so no quota resets unused; one line each, details on a press. */
export function createUsagePage(store: UsageStore) {
  return function UsagePage({ theme, layout }: PluginSurfaceProps) {
    const { snapshot } = useLiveState(store);
    const s = styles(theme);
    return (
      <Page theme={theme} layout={layout} maxWidth={900}>
        <UsageStatus store={store} theme={theme}>
          <Text style={{ ...s.muted, flexShrink: 1 }}>{LEGEND}</Text>
        </UsageStatus>
        <View>
          {(snapshot?.accounts ?? []).map((account) => (
            <AccountRow key={account.id} account={account} theme={theme} compact={layout.compact} />
          ))}
        </View>
      </Page>
    );
  };
}
