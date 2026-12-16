import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginHostProps, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { type ReactNode, type Ref, useEffect, useState } from "react";
import { Pressable, type ScrollView as NativeScrollView, Text, View } from "react-native";
import { ago } from "../shared/format";
import type { Tone } from "../shared/tone";
import { Mark } from "./mark";

export type Themed = Pick<PluginHostProps, "theme">;

export function styles(theme: PluginTheme) {
  const base = theme.fontSize?.base ?? 13;
  const sm = theme.fontSize?.sm ?? 12;
  const lg = theme.fontSize?.lg ?? 15;
  return {
    text: { color: theme.colors.foreground, fontSize: base },
    strong: { color: theme.colors.foreground, fontSize: base, fontWeight: "600" as const },
    value: { color: theme.colors.foreground, fontSize: lg, fontWeight: "600" as const },
    muted: { color: theme.colors.foregroundMuted, fontSize: sm },
    caption: { color: theme.colors.foregroundMuted, fontSize: Math.max(10, sm - 1) },
    problem: { color: theme.colors.statusWarning, fontSize: base },
    row: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "space-between" as const, gap: 8 },
    label: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
    section: { gap: 6, borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 10 },
    card: { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, backgroundColor: theme.colors.surface1 },
  };
}

/** The time, rendering again every `periodMs`, so text such as "3m ago" or "in 2h" moves with the clock, not only with new data. */
export function useNow(periodMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), periodMs);
    return () => clearInterval(timer);
  }, [periodMs]);
  return now;
}

const HEX6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
/** Fallback orange when a theme supplies non-hex status colors; readable on light and dark surfaces. */
const HIGH_FALLBACK = "#f97316";

/** Midpoint of the theme's warning and danger colors when both are 6-digit hex, so orange fits custom themes. */
function highColor(theme: PluginTheme): string {
  const first = HEX6.exec(theme.colors.statusWarning);
  const second = HEX6.exec(theme.colors.statusDanger);
  if (!first || !second) return HIGH_FALLBACK;
  const mix = (index: number) =>
    Math.round((Number.parseInt(first[index] ?? "0", 16) + Number.parseInt(second[index] ?? "0", 16)) / 2)
      .toString(16)
      .padStart(2, "0");
  return `#${mix(1)}${mix(2)}${mix(3)}`;
}

/** The theme's status color for warning, high (orange), and danger; `ok` gets the caller's neutral color. */
export function toneColor(theme: PluginTheme, tone: Tone, ok: string): string {
  switch (tone) {
    case "danger":
      return theme.colors.statusDanger;
    case "high":
      return highColor(theme);
    case "warning":
      return theme.colors.statusWarning;
    case "ok":
      return ok;
  }
}

/** Bold for warning, high, and danger, so the state does not rest on color alone; red and green look alike to many. */
const TONE_WEIGHT: Record<Tone, "400" | "600"> = { ok: "400", warning: "600", high: "600", danger: "600" };

/**
 * Blue, for quota to use before it resets unused: a call to act, not a problem. Fixed, because
 * Paseo's theme has no hue apart from its status colors; its accent is the same green as success.
 * Readable on light and dark surfaces alike.
 */
export const USE_FIRST_COLOR = "#3b82f6";

/** `USE_FIRST_COLOR` for quota to use before it resets unused, else the tone's color. Bold either way when it calls for action. */
export function emphasis(theme: PluginTheme, tone: Tone, accent: boolean, ok: string) {
  return accent
    ? { color: USE_FIRST_COLOR, fontWeight: "600" as const }
    : { color: toneColor(theme, tone, ok), fontWeight: TONE_WEIGHT[tone] };
}

/** One line of 12px text, muted unless its tone, or `accent`, says otherwise. */
export function TonedText({
  theme,
  tone,
  accent = false,
  children,
}: {
  theme: PluginTheme;
  tone: Tone;
  accent?: boolean;
  children: string;
}) {
  return (
    <Text
      numberOfLines={1}
      style={{ fontSize: styles(theme).muted.fontSize, ...emphasis(theme, tone, accent, theme.colors.foregroundMuted) }}
    >
      {children}
    </Text>
  );
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function percentOf(value: number) {
  return `${clamp(value) * 100}%` as const;
}

/**
 * A filled bar; `fraction` from 0 to 1, green while fine, `USE_FIRST_COLOR` with quota to use before
 * it resets. `elapsed`, from 0 to 1, marks how far through its window the limit is: a fill short of
 * the mark is quota going unused, one past it is running out early. A paler extension shows where
 * the fill ends at the reset if the pace so far holds; it reaching the end means running out.
 */
export function Meter({
  theme,
  fraction,
  tone,
  accent = false,
  elapsed = null,
  height = 6,
}: {
  theme: PluginTheme;
  fraction: number;
  tone: Tone;
  accent?: boolean;
  elapsed?: number | null;
  height?: number;
}) {
  const color = accent ? USE_FIRST_COLOR : toneColor(theme, tone, theme.colors.statusSuccess);
  // Too early in the window, the pace is noise.
  const projected = elapsed !== null && elapsed >= 0.02 ? clamp(fraction / elapsed) : null;
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: theme.colors.surface2, overflow: "hidden" }}>
      {projected !== null && projected > fraction ? (
        <View
          style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: percentOf(projected), backgroundColor: color, opacity: 0.3 }}
        />
      ) : null}
      <View style={{ width: percentOf(fraction), height: "100%", backgroundColor: color }} />
      {elapsed === null ? null : (
        <View
          accessibilityLabel={`${Math.round(clamp(elapsed) * 100)}% of the window elapsed`}
          style={{
            position: "absolute",
            left: percentOf(elapsed),
            top: 0,
            bottom: 0,
            width: 2,
            marginLeft: -1,
            backgroundColor: theme.colors.foreground,
          }}
        />
      )}
    </View>
  );
}

/** What a screen leaves between its edge and its column. */
export function pagePadding(compact: boolean): number {
  return compact ? 16 : 24;
}

/** A screen's scrolling, centered column; `scrollRef` reaches the scroll view, to scroll it. */
export function Page({
  theme,
  layout,
  maxWidth,
  scrollRef,
  children,
}: Pick<PluginSurfaceProps, "theme" | "layout"> & { maxWidth: number; scrollRef?: Ref<NativeScrollView>; children: ReactNode }) {
  return (
    <ScrollView
      ref={scrollRef}
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: pagePadding(layout.compact) }}
    >
      <View style={{ width: "100%", maxWidth, alignSelf: "center", gap: 16 }}>{children}</View>
    </ScrollView>
  );
}

/**
 * A read's first lines: `children` beside "Updated 3m ago · Refresh", which forces a fresh read,
 * then why reads failed, one line each.
 */
export function ReadStatus({
  theme,
  label,
  refreshing,
  fetchedAt,
  onRefresh,
  problems,
  children,
}: {
  theme: PluginTheme;
  /** What it refreshes, for screen readers: "Refresh usage". */
  label: string;
  refreshing: boolean;
  fetchedAt: number | null;
  onRefresh: () => void;
  problems: readonly string[];
  children: ReactNode;
}) {
  const now = useNow(30_000);
  const updated = fetchedAt === null ? "Refresh" : `Updated ${ago(now - fetchedAt)} · Refresh`;
  const s = styles(theme);
  return (
    <>
      <View style={{ ...s.row, flexWrap: "wrap" }}>
        {children}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          disabled={refreshing}
          onPress={onRefresh}
          style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
        >
          {/* One 16 px slot for both, so the screen does not shift when a refresh starts or ends. */}
          <View style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
            {refreshing ? (
              <Mark theme={theme} size={16} turning />
            ) : (
              <Icon name="RotateCw" size={14} color={theme.colors.foregroundMuted} />
            )}
          </View>
          <Text style={s.muted}>{refreshing ? "Refreshing…" : updated}</Text>
        </Pressable>
      </View>
      {problems.map((problem) => (
        <Text key={problem} style={s.problem}>
          {problem}
        </Text>
      ))}
    </>
  );
}

/** A muted Lucide icon and title over a group of rows: "Top processes · by CPU". */
export function SectionHeading({ theme, icon, children }: { theme: PluginTheme; icon: string; children: string }) {
  const s = styles(theme);
  return (
    <View style={s.label}>
      <Icon name={icon} size={14} color={theme.colors.foregroundMuted} />
      <Text style={s.muted}>{children}</Text>
    </View>
  );
}

const POPOVER_WIDTH = 380;

/** The link at the foot of a popover to the screen holding the rest. */
export interface PopoverLink {
  label: string;
  onPress: () => void;
}

/**
 * Every popover and sheet: `header` pinned at the top, `children` scrolling when tall, then `open`
 * pinned at the foot. Paseo hands a popover a bare canvas it bounds, so the frame brings its own
 * padding and fills the canvas, scrolling within it; Paseo's `ScrollView` shares a sheet's drag gestures.
 */
export function PopoverFrame({
  theme,
  layout,
  header,
  open,
  children,
}: Pick<PluginHostProps, "theme" | "layout"> & { header: ReactNode; open: PopoverLink | null; children: ReactNode }) {
  return (
    <View style={{ flex: 1, minHeight: 0, gap: 12, padding: 12, width: layout.compact ? undefined : POPOVER_WIDTH }}>
      {header}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 12 }}>
        {children}
      </ScrollView>
      {open ? (
        <Pressable
          accessibilityRole="link"
          onPress={open.onPress}
          style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: layout.compact ? 44 : 24 }}
        >
          <Text style={{ ...styles(theme).muted, fontSize: styles(theme).text.fontSize }}>{open.label}</Text>
          <Icon name="ChevronRight" size={12} color={theme.colors.foregroundMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}
