import { countdown, DAY_MS, epoch } from "../../shared/format";
import type { PullRequestGroupId, PullRequestSectionId, PullRequestTone, PullRequestsView } from "../../shared/pull-requests";
import type { Assessed, Attention } from "./attention";
import type { BatchKind } from "./github";

/** A review request older than this turns the note to warning. */
const OLD_REQUEST_MS = 2 * DAY_MS;

/** Of a group's segment tones, the one that speaks for it on phones: the most urgent. */
const URGENCY: Record<PullRequestTone, number> = { muted: 0, info: 1, success: 2, warning: 3, danger: 4 };

/** The tone of each actionable pull-request kind, shared by workspace badges and footer groups. */
export const ACTION_TONES: Record<Attention["kind"], PullRequestTone> = {
  respond: "danger",
  merge: "success",
  checks: "danger",
  approved: "warning",
  stuck: "warning",
  rereview: "info",
  review: "info",
};

/**
 * The footer's groups: the viewer's own pull requests, then others' asking for a review. Each
 * lists its sections in the screen's order and the reads whose failure leaves pull requests out of it.
 */
const GROUPS: readonly {
  id: PullRequestGroupId;
  label: string;
  /** Its count's word on phones: "7 mine". */
  short: string;
  kinds: readonly BatchKind[];
  sections: Partial<Record<Attention["kind"], string>>;
}[] = [
  {
    id: "mine",
    label: "My PRs",
    short: "mine",
    kinds: ["authored", "workspaces"],
    sections: {
      merge: "ready to merge",
      approved: "approved but can't merge yet",
      respond: "to respond to",
      checks: "with failing checks",
      stuck: "stuck",
    },
  },
  {
    id: "theirs",
    label: "To review",
    short: "to review",
    kinds: ["reviewRequests"],
    sections: {
      rereview: "to re-review",
      review: "to review",
    },
  },
];

/** How long the oldest open review request among `items` has waited, "4d", and its tone; null when GitHub did not say. */
function oldestRequest(items: readonly Assessed[], now: number): { age: string; tone: PullRequestTone } | null {
  const times = items.flatMap(({ pr }) => {
    const time = epoch(pr.reviewRequested.nodes[0]?.createdAt);
    return time === null ? [] : [time];
  });
  if (times.length === 0) return null;
  const waited = now - Math.min(...times);
  return { age: countdown(waited, { largest: true }), tone: waited > OLD_REQUEST_MS ? "warning" : "muted" };
}

const SEPARATOR: PullRequestsView["compact"][number] = { text: " · ", tone: "muted" };

interface GroupedSection {
  id: PullRequestSectionId;
  items: readonly Assessed[];
}

/**
 * The footer's groups, those with pull requests needing the viewer or a failed read, and its line
 * on phones. `missing` words what each failed read leaves out: "some review requests".
 */
export function buildGroups(
  sections: readonly GroupedSection[],
  missing: ReadonlyMap<BatchKind, string>,
  now: number,
): Pick<PullRequestsView, "groups" | "compact"> {
  const built = GROUPS.map(({ id, label, short, kinds, sections: own }) => {
    const mine = sections.flatMap((section) => {
      const kind = section.id;
      if (kind === "optional" || kind === "waiting") return [];
      const words = own[kind];
      return words === undefined ? [] : [{ ...section, tone: ACTION_TONES[kind], words }];
    });
    const segments = mine.map(({ id: section, items, tone, words }) => ({
      section,
      count: items.length,
      tone,
      label: `${items.length} ${words}`,
    }));
    const oldest =
      id === "theirs"
        ? oldestRequest(
            mine.flatMap(({ items }) => items),
            now,
          )
        : null;
    const failed = kinds.flatMap((kind) => missing.get(kind) ?? []);
    const partial = failed.length > 0 ? failed.join(" and ") : null;
    const says = segments.length > 0 ? segments.map((segment) => segment.label).join(", ") : "nothing loaded";
    const detail = `${label}: ${says}${oldest ? `, the oldest asked ${oldest.age} ago` : ""}.${partial ? ` Couldn't load ${partial}.` : ""}`;
    const count = segments.reduce((total, segment) => total + segment.count, 0);
    const tone = segments.reduce<PullRequestTone>(
      (worst, segment) => (URGENCY[segment.tone] > URGENCY[worst] ? segment.tone : worst),
      "muted",
    );
    return {
      group: { id, label, segments, note: oldest && { text: `oldest ${oldest.age}`, tone: oldest.tone }, partial, detail },
      count,
      tone,
      short,
    };
  });
  const shown = built.filter(({ group }) => group.segments.length > 0 || group.partial !== null);
  const counts = built
    .filter(({ count }) => count > 0)
    .flatMap(({ count, tone, short }, index) => [...(index > 0 ? [SEPARATOR] : []), { text: `${count} ${short}`, tone }]);
  const partial = built.some(({ group }) => group.partial !== null);
  let compact = counts;
  if (counts.length === 0) compact = [partial ? { text: "⚠ partial", tone: "warning" } : { text: "all clear", tone: "muted" }];
  else if (partial) compact = [...counts, { text: " ⚠", tone: "warning" }];
  return { groups: shown.map(({ group }) => group), compact };
}
