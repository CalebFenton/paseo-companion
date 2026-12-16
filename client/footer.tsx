import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput, PluginScreenLocation, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { type SidebarIcon, SidebarRow, SidebarSeparator } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useState } from "react";
import { type LayoutChangeEvent, Pressable, Text, View } from "react-native";
import type { Tone } from "../shared/tone";
import { toneColor, USE_FIRST_COLOR } from "./ui";

/** Fallback sidebar label size when a host omits `theme.fontSize`. */
const LABEL_FONT_SIZE = 14;

/**
 * What a footer row spends beside its label and values: the button's padding (8 + 8), its icon
 * (16), the gap after the icon (8), and the trailing slot's right padding (8).
 */
const ROW_CHROME = 48;

/** A 320 px sidebar's row, used until the row reports its width. */
const UNMEASURED_ROW_WIDTH = 304;

const VALUE_GAP = 8;

/** The height of the one line of values a row shows. */
const VALUE_LINE = 20;

/** One footer row: the screen it opens and the values beside its label. */
export interface FooterRowSpec {
  /** Tells the item's rows apart: "mine", "alert". */
  id: string;
  icon: SidebarIcon;
  label: string;
  open: PluginOpenScreenInput;
  /** The values; null for none. */
  trailing: ReactNode;
}

function sameParams(current: PluginScreenLocation, open: PluginOpenScreenInput): boolean {
  const params = open.params ?? {};
  return Object.entries(params).every(([key, value]) => current.params[key] === value);
}

interface RowProps {
  row: FooterRowSpec;
  item: PluginSidebarItemProps;
  many: boolean;
  active: boolean;
}

function Row({ row, item, many, active, trailing }: RowProps & { trailing: ReactNode }) {
  return (
    <SidebarRow
      {...(many ? { id: row.id } : {})}
      icon={row.icon}
      label={row.label}
      active={active}
      onPress={() => item.openScreen(row.open)}
      trailing={trailing}
    />
  );
}

/**
 * A wide layout's row. Paseo's row gives its values all the width they ask for and wraps the label
 * in what is left, so this row bounds the values: its own width less the label's. It measures the
 * label on a hidden copy, as Paseo's own is out of the plugin's reach.
 */
function BoundedRow(props: RowProps) {
  const { row } = props;
  const [rowWidth, setRowWidth] = useState(UNMEASURED_ROW_WIDTH);
  const [labelWidth, setLabelWidth] = useState(row.label.length * 8);
  const room = Math.max(0, rowWidth - labelWidth - ROW_CHROME);
  return (
    <View onLayout={(event: LayoutChangeEvent) => setRowWidth(event.nativeEvent.layout.width)}>
      <Text
        aria-hidden
        numberOfLines={1}
        onLayout={(event: LayoutChangeEvent) => setLabelWidth(event.nativeEvent.layout.width)}
        style={{ position: "absolute", opacity: 0, pointerEvents: "none", fontSize: props.item.theme.fontSize?.base ?? LABEL_FONT_SIZE }}
      >
        {row.label}
      </Text>
      <Row {...props} trailing={row.trailing === null ? null : <View style={{ maxWidth: room }}>{row.trailing}</View>} />
    </View>
  );
}

/**
 * A feature's footer item: a separator, then its rows. A phone's row shows one short line, which
 * needs no bound. The first row opening the current screen is the active one, so rows sharing a
 * screen light up once.
 */
export function FooterRows({ item, rows }: { item: PluginSidebarItemProps; rows: readonly FooterRowSpec[] }) {
  const current = item.currentScreen;
  const active = current ? rows.find(({ open }) => open.screenId === current.screenId && sameParams(current, open)) : undefined;
  return (
    <>
      <SidebarSeparator />
      {rows.map((row) => {
        const props = { row, item, many: rows.length > 1, active: row === active };
        return item.layout.compact ? <Row key={row.id} {...props} trailing={row.trailing} /> : <BoundedRow key={row.id} {...props} />;
      })}
    </>
  );
}

export interface FooterValue {
  key: string;
  node: ReactNode;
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
 * Values in order on one line, then ⚠ when `warning`, which always keeps its place. Values the
 * line has no room for wrap onto a second line, which the box cuts off: a value shows whole or
 * not at all, and no value is measured.
 */
export function FooterValues({
  theme,
  values,
  warning = false,
}: {
  theme: PluginTheme;
  values: readonly FooterValue[];
  warning?: boolean;
}) {
  return (
    <>
      <View
        style={{
          flexShrink: 1,
          flexDirection: "row",
          flexWrap: "wrap",
          justifyContent: "flex-end",
          columnGap: VALUE_GAP,
          height: VALUE_LINE,
          overflow: "hidden",
        }}
      >
        {values.map(({ key, node }) => (
          <View key={key} style={{ height: VALUE_LINE, justifyContent: "center" }}>
            {node}
          </View>
        ))}
      </View>
      {warning ? <FooterWarning theme={theme} /> : null}
    </>
  );
}

/**
 * The footer's colors: muted when fine, so a calm footer looks calm; the warning color; bold
 * danger; bold blue for quota to use before it resets unused. Shape (an arrow, "full", ⚠) says the
 * same, so color is never the only signal.
 */
function footerEmphasis(theme: PluginTheme, tone: Tone, accent = false) {
  if (accent) return { color: USE_FIRST_COLOR, fontWeight: "600" as const };
  const color = toneColor(theme, tone, theme.colors.foregroundMuted);
  return { color, fontWeight: tone === "danger" || tone === "high" ? ("600" as const) : ("400" as const) };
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
  const fontSize = theme.fontSize?.sm ?? 12;
  return (
    <Text numberOfLines={1} style={{ fontSize, fontVariant: ["tabular-nums"], ...emphasis, ...(color ? { color } : {}) }}>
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
