import { readFileSync } from "node:fs";
import type { PluginNotifications, PluginNotificationSendInput } from "@getpaseo/plugin/server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { PullRequestsView } from "../shared/pull-requests";
import type { SystemAlert } from "../shared/system";
import type { UsageView } from "../shared/usage";
import { createNotifier, pullRequestNotifications, systemNotifications, usageNotifications } from "./notifications";

const usageFixture = z
  .object({ view: z.custom<UsageView>() })
  .parse(JSON.parse(readFileSync(new URL("../fixtures/usage.view.json", import.meta.url), "utf8"))).view;
const usageNow = z
  .object({ now: z.number() })
  .parse(JSON.parse(readFileSync(new URL("../fixtures/usage.input.json", import.meta.url), "utf8"))).now;

const prFixture = z
  .object({ view: z.custom<PullRequestsView>() })
  .parse(JSON.parse(readFileSync(new URL("../fixtures/pull-requests.view.json", import.meta.url), "utf8"))).view;

describe("notifications", () => {
  it("extracts unused, redeem, and reached alerts from a usage view", () => {
    const alerts = usageNotifications(usageFixture, usageNow);
    const keys = [...alerts.keys()];
    expect(keys.some((key) => key.startsWith("usage:unused:"))).toBe(true);
    expect(keys.some((key) => key.startsWith("usage:redeem:"))).toBe(true);
    expect(keys.some((key) => key.startsWith("usage:reached:"))).toBe(true);
  });

  it("extracts actionable PR alerts, skips folded bots, and targets workspaces when checked out", () => {
    const alerts = pullRequestNotifications(prFixture);
    expect(alerts.size).toBeGreaterThan(0);
    const values = [...alerts.values()];
    expect(values.some((entry) => entry.open?.type === "workspace")).toBe(true);
    expect(values.map((entry) => entry.open)).toContainEqual({ type: "screen", screenId: "pull-requests" });
    expect(values.every((entry) => !entry.body.includes("dependabot"))).toBe(true);
  });

  it("keys system alerts by id and tone so warning-to-danger escalation notifies once", () => {
    const warn: SystemAlert = {
      id: "filesystem:/srv/data",
      kind: "filesystem",
      label: "/srv/data",
      text: "88% · 400 GB free",
      short: "/srv/data 88%",
      tone: "warning",
      detail: "/srv/data is 88% full: 400 GB free of 3.5 TB.",
    };
    const danger: SystemAlert = { ...warn, tone: "danger", text: "96% · 120 GB free" };
    const sent: PluginNotificationSendInput[] = [];
    const sink: PluginNotifications = {
      send: async (input) => {
        sent.push(input);
        return { status: "sent", notificationId: `n-${sent.length}` };
      },
    };
    const notifier = createNotifier(sink, () => true);

    // Baseline never fires.
    notifier.notify("system", systemNotifications("box", [warn]));
    expect(sent).toStrictEqual([]);
    // Steady warning never repeats.
    notifier.notify("system", systemNotifications("box", [warn]));
    expect(sent).toStrictEqual([]);
    // Escalation to danger fires once.
    notifier.notify("system", systemNotifications("box", [danger]));
    expect(sent.map((item) => item.key)).toStrictEqual(["system:filesystem:/srv/data:danger"]);
    // Steady danger does not repeat.
    notifier.notify("system", systemNotifications("box", [danger]));
    expect(sent).toHaveLength(1);
    // Clearing and recurring notifies again.
    notifier.notify("system", systemNotifications("box", []));
    notifier.notify("system", systemNotifications("box", [warn]));
    expect(sent.map((item) => item.key)).toStrictEqual(["system:filesystem:/srv/data:danger", "system:filesystem:/srv/data:warning"]);
  });

  it("respects category enable toggles without replaying suppressed events later", () => {
    const sent: PluginNotificationSendInput[] = [];
    const sink: PluginNotifications = {
      send: async (input) => {
        sent.push(input);
        return { status: "sent", notificationId: "n-1" };
      },
    };
    let enabled = false;
    const notifier = createNotifier(sink, () => enabled);
    notifier.notify("usage", new Map());
    notifier.notify("usage", new Map([["k1", { key: "k1", title: "T", body: "B" }]]));
    expect(sent).toStrictEqual([]);
    enabled = true;
    notifier.notify("usage", new Map([["k1", { key: "k1", title: "T", body: "B" }]]));
    expect(sent).toStrictEqual([]);
    notifier.notify(
      "usage",
      new Map([
        ["k1", { key: "k1", title: "T", body: "B" }],
        ["k2", { key: "k2", title: "T2", body: "B2" }],
      ]),
    );
    expect(sent.map((item) => item.key)).toStrictEqual(["k2"]);
  });

  it("waits for saved settings before delivering early startup transitions", async () => {
    const sent: PluginNotificationSendInput[] = [];
    const sink: PluginNotifications = {
      send: async (input) => {
        sent.push(input);
        return { status: "sent", notificationId: "n-1" };
      },
    };
    let enabled = true;
    const gate = Promise.withResolvers<void>();
    const notifier = createNotifier(sink, () => enabled, gate.promise);

    notifier.notify("system", new Map());
    notifier.notify("system", new Map([["k1", { key: "k1", title: "Disk", body: "Full" }]]));
    expect(sent).toStrictEqual([]);

    enabled = false;
    gate.resolve();
    await Promise.resolve();
    expect(sent).toStrictEqual([]);
  });
});
