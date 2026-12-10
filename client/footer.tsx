import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput, PluginScreenLocation, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { type SidebarIcon, SidebarRow, SidebarSeparator } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useState } from "react";
import { type LayoutChangeEvent, Pressable, Text, View } from "react-native";
import type { Tone } from "../shared/tone";
import { USE_FIRST_COLOR } from "./ui";

/** Paseo's sidebar label size (`theme.fontSize.base`), which the plugin theme does not carry. */
const LABEL_FONT_SIZE = 14;

/**
 * What a footer row spends beside its label and values: the button's padding (8 + 8), its icon
 * (16), the gap after the icon (8), and the trailing slot's right padding (8).
 */
const ROW_CHROME = 48;

/** A 320 px sidebar's row, used until the row reports its width. */
const UNMEASURED_ROW_WIDTH = 304;

const VALUE_GAP = 8;

/** Room kept for "+N" when a row drops values. */
const MORE_WIDTH = 24;

/** Room kept for the ⚠ after a row's values. */
const WARNING_WIDTH = 20;

/** One footer row: the screen it opens and the values beside its label. */
export interface FooterRowSpec {
  /** Tells the item's rows apart: "mine", "alert". */
  id: string;
  icon: SidebarIcon;
  label: string;
  open: PluginOpenScreenInput;
  /** The values, given the width they may take without wrapping the label; null for none. */
  trailing: ((budget: number) => ReactNode) | null;
}

function sameParams(current: PluginScreenLocation, open: PluginOpenScreenInput): boolean {
  const params = open.params ?? {};
  return Object.entries(params).every(([key, value]) => current.params[key] === value);
}

function FooterRow({ row, item, many, active }: { row: FooterRowSpec; item: PluginSidebarItemProps; many: boolean; active: boolean }) {
  const [rowWidth, setRowWidth] = useState(UNMEASURED_ROW_WIDTH);
  const [labelWidth, setLabelWidth] = useState(row.label.length * 8);
  const budget = Math.max(0, rowWidth - labelWidth - ROW_CHROME);
  return (
    <View onLayout={(event: LayoutChangeEvent) => setRowWidth(event.nativeEvent.layout.width)}>
      <Text
        aria-hidden
        numberOfLines={1}
        onLayout={(event: LayoutChangeEvent) => setLabelWidth(event.nativeEvent.layout.width)}
        style={{ position: "absolute", opacity: 0, fontSize: LABEL_FONT_SIZE }}
      >
        {row.label}
      </Text>
      <SidebarRow
        {...(many ? { id: row.id } : {})}
        icon={row.icon}
        label={row.label}
        active={active}
        onPress={() => item.openScreen(row.open)}
        trailing={row.trailing?.(budget)}
      />
    </View>
  );
}

/**
 * A feature's footer item: a separator, then its rows. Each row measures itself and its label, so
 * its values get the width left beside the label and never push the label onto a second line. The
 * first row opening the current screen is the active one, so rows sharing a screen light up once.
 */
export function FooterRows({ item, rows }: { item: PluginSidebarItemProps; rows: readonly FooterRowSpec[] }) {
  const current = item.currentScreen;
  const active = current ? rows.find(({ open }) => open.screenId === current.screenId && sameParams(current, open)) : undefined;
  return (
    <>
      <SidebarSeparator />
      {rows.map((row) => (
        <FooterRow key={row.id} row={row} item={item} many={rows.length > 1} active={row === active} />
      ))}
    </>
  );
}

/**
 * How many values, in order, fit in `budget` px with `VALUE_GAP` between them, keeping room for
 * "+N" when some are left out; null until every value is measured.
 */
function fitCount(widths: readonly (number | undefined)[], budget: number): number | null {
  if (widths.some((width) => width === undefined)) return null;
  let used = 0;
  for (const [index, width = 0] of widths.entries()) {
    const next = used + (index > 0 ? VALUE_GAP : 0) + width;
    const more = index < widths.length - 1 ? VALUE_GAP + MORE_WIDTH : 0;
    if (next + more > budget) return index;
    used = next;
  }
  return widths.length;
}

export interface FooterValue {
  key: string;
  node: ReactNode;
  /** Lower keeps its place longer when not all fit; defaults to the value's position. */
  rank?: number;
}

/** ⚠ in the warning color: some of what the row stands for could not be read; its button's label says what. */
export function FooterWarning({ theme }: { theme: PluginTheme }) {
  return (
    <FooterText theme={theme} tone="warning">
      ⚠
    </FooterText>
  );
}

/**
 * Values in priority order, as many whole ones as fit in `budget`, then a muted "+N" for the rest,
 * then ⚠ when `warning`, which always keeps its place. A value is never cut. Each is measured off
 * screen first, so nothing shows until all are measured.
 */
export function FitValues({
  theme,
  budget,
  values,
  warning = false,
}: {
  theme: PluginTheme;
  budget: number;
  values: readonly FooterValue[];
  warning?: boolean;
}) {
  const [widths, setWidths] = useState<ReadonlyMap<string, number>>(new Map());
  // Values are dropped by rank but shown in their own order, so a value never moves when another drops.
  const byRank = values
    .map((value, index) => ({ value, rank: value.rank ?? index, index }))
    .toSorted((a, b) => a.rank - b.rank || a.index - b.index);
  const count = fitCount(
    byRank.map(({ value }) => widths.get(value.key)),
    budget - (warning ? WARNING_WIDTH : 0),
  );
  const kept = new Set(byRank.slice(0, count ?? 0).map(({ value }) => value.key));
  const measure = (key: string) => (event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout;
    setWidths((known) => (known.get(key) === width ? known : new Map(known).set(key, width)));
  };
  const left = count === null ? 0 : values.length - count;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: VALUE_GAP }}>
      {/* Measured as Paseo's own usage strip measures: a zero-size clipping box here left the System row empty on phones. */}
      <View
        aria-hidden
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={{ position: "absolute", top: 0, left: 0, width: 10_000, opacity: 0 }}
      >
        {values.map(({ key, node }) => (
          <View key={key} onLayout={measure(key)} style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center" }}>
            {node}
          </View>
        ))}
      </View>
      {values
        .filter(({ key }) => kept.has(key))
        .map(({ key, node }) => (
          <View key={key}>{node}</View>
        ))}
      {left > 0 ? <FooterText theme={theme}>{`+${left}`}</FooterText> : null}
      {warning ? <FooterWarning theme={theme} /> : null}
    </View>
  );
}

/**
 * The footer's colors: muted when fine, so a calm footer looks calm; the warning color; bold
 * danger; bold blue for quota to use before it resets unused. Shape (an arrow, "full", ⚠) says the
 * same, so color is never the only signal.
 */
export function footerEmphasis(theme: PluginTheme, tone: Tone, accent = false) {
  if (accent) return { color: USE_FIRST_COLOR, fontWeight: "600" as const };
  if (tone === "danger") return { color: theme.colors.statusDanger, fontWeight: "600" as const };
  return { color: tone === "warning" ? theme.colors.statusWarning : theme.colors.foregroundMuted, fontWeight: "400" as const };
}

/** One line of footer text with digits of one width, so a number that changes does not shift its neighbors. */
export function FooterText({
  theme,
  tone = "ok",
  accent = false,
  color,
  children,
}: {
  theme: PluginTheme;
  tone?: Tone;
  accent?: boolean;
  /** Overrides the tone's color, for a value such as a name that carries no state. */
  color?: string;
  children: ReactNode;
}) {
  const emphasis = footerEmphasis(theme, tone, accent);
  return (
    <Text numberOfLines={1} style={{ fontSize: 12, fontVariant: ["tabular-nums"], ...emphasis, ...(color ? { color } : {}) }}>
      {children}
    </Text>
  );
}

/**
 * A row's values as one button that opens their popover (a sheet on phones), while the row itself
 * opens the screen. `detail` is everything the values say, for screen readers and the tooltip.
 */
export function PeekButton({ detail, onPress, children }: { detail: string; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail}
      onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: VALUE_GAP, minHeight: 24 }}
    >
      {children}
    </Pressable>
  );
}
