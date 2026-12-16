import type { PluginNotifications, PluginNotificationSendInput } from "@getpaseo/plugin/server";
import { countdown, percent } from "../shared/format";
import { PULL_REQUESTS_SCREEN, type PullRequestSectionId, type PullRequestsView } from "../shared/pull-requests";
import { SYSTEM_SCREEN, type SystemAlert } from "../shared/system";
import { fullestWeeklyOf, USAGE_SCREEN, type UsageView } from "../shared/usage";

export type NotificationCategory = "usage" | "pullRequests" | "system";

const PR_NOTIFY_TITLES: Partial<Record<PullRequestSectionId, string>> = {
  respond: "PR needs reply",
  checks: "PR checks failing",
  merge: "PR ready to merge",
  rereview: "PR ready for re-review",
  review: "Review requested",
};

/** Active usage alerts keyed by stable transition id. */
export function usageNotifications(view: UsageView, now: number): Map<string, PluginNotificationSendInput> {
  const alerts = new Map<string, PluginNotificationSendInput>();
  for (const account of view.accounts) {
    const weekly = fullestWeeklyOf(account);
    if (account.accent && weekly?.resetsAt !== null && weekly?.resetsAt !== undefined) {
      const key = `usage:unused:${account.id}`;
      alerts.set(key, {
        key,
        title: `Use ${account.title} first`,
        body: `${percent(100 - weekly.usedPct)} resets unused in ${countdown(weekly.resetsAt - now, { largest: true })}.`,
        open: { type: "screen", screenId: USAGE_SCREEN },
      });
    }
    if (account.redeem) {
      const key = `usage:redeem:${account.id}`;
      alerts.set(key, {
        key,
        title: `Unlock ${account.title}`,
        body: `Weekly limit is full until ${countdown(account.redeem.backAt - now, { largest: true })}; a banked full reset can unlock it now.`,
        open: { type: "screen", screenId: USAGE_SCREEN },
      });
    }
    if (weekly?.outlook === "reached") {
      const key = `usage:reached:${account.id}`;
      alerts.set(key, {
        key,
        title: `${account.title} limit reached`,
        body:
          weekly.resetsAt === null
            ? "Weekly quota is full."
            : `Weekly quota is full; resets in ${countdown(weekly.resetsAt - now, { largest: true })}.`,
        open: { type: "screen", screenId: USAGE_SCREEN },
      });
    }
  }
  return alerts;
}

/** Active pull-request alerts (excluding folded bot updates) keyed by stable transition id. */
export function pullRequestNotifications(view: PullRequestsView): Map<string, PluginNotificationSendInput> {
  const alerts = new Map<string, PluginNotificationSendInput>();
  for (const section of view.sections) {
    const title = PR_NOTIFY_TITLES[section.id];
    if (!title) continue;
    for (const row of section.rows) {
      const key = `pr:${section.id}:${row.key}`;
      alerts.set(key, {
        key,
        title,
        body: `${row.title} · ${row.subtitle}`,
        open: row.workspaceId ? { type: "workspace", workspaceId: row.workspaceId } : { type: "screen", screenId: PULL_REQUESTS_SCREEN },
      });
    }
  }
  return alerts;
}

/** Active system alerts (already hysteresis-filtered) keyed by alert id and tone so escalations notify once. */
export function systemNotifications(host: string, list: readonly SystemAlert[]): Map<string, PluginNotificationSendInput> {
  const alerts = new Map<string, PluginNotificationSendInput>();
  for (const alert of list) {
    const key = `system:${alert.id}:${alert.tone}`;
    alerts.set(key, {
      key,
      title: `${host}: ${alert.label}`,
      body: alert.detail,
      open: { type: "screen", screenId: SYSTEM_SCREEN },
    });
  }
  return alerts;
}

/**
 * Sends notifications only on state transitions after an initial baseline snapshot has been seen,
 * so starting or reloading the plugin never replays already-active alerts. When `ready` is given,
 * delivery waits for saved settings to load before checking `isEnabled`.
 */
export function createNotifier(
  notifications: PluginNotifications,
  isEnabled: (category: NotificationCategory) => boolean,
  ready?: Promise<unknown>,
) {
  const baselines = new Map<NotificationCategory, Set<string>>();

  const send = (category: NotificationCategory, payloads: readonly PluginNotificationSendInput[]): void => {
    if (!isEnabled(category)) return;
    for (const payload of payloads) {
      void notifications.send(payload).catch((error: unknown) => {
        console.error(`notifications (${category}): send failed`, error);
      });
    }
  };

  const notify = (category: NotificationCategory, active: ReadonlyMap<string, PluginNotificationSendInput>): void => {
    const previous = baselines.get(category);
    baselines.set(category, new Set(active.keys()));
    // First snapshot establishes baseline only.
    if (previous === undefined) return;
    const added = [...active].flatMap(([key, payload]) => (previous.has(key) ? [] : [payload]));
    if (added.length === 0) return;
    if (ready) void ready.then(() => send(category, added));
    else send(category, added);
  };

  return { notify };
}
