import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** How account cards word a reset: time left, "4d 9h", or the device's local time, "Tue 2:40 PM". */
const resetTimesSchema = z.enum(["countdown", "clock"]);
export type ResetTimes = z.infer<typeof resetTimesSchema>;

const displaySettingsSchema = z.object({ resetTimes: resetTimesSchema.default("countdown") });

/** Kept per device: a phone and a desktop may want resets worded differently. */
export const displaySettings = defineSettings({ id: "display", scope: "device", version: 1, schema: displaySettingsSchema });

const notificationsSchema = z.object({
  usage: z.boolean().default(true),
  pullRequests: z.boolean().default(true),
  system: z.boolean().default(true),
});

const companionSettingsSchema = z.object({
  /** Expose the compact `account_usage` read-only tool to agent sessions when the provider supports tools. */
  usageAgentTool: z.boolean().default(true),
  notifications: notificationsSchema.default({ usage: true, pullRequests: true, system: true }),
});

/** Host-wide plugin settings shared by the daemon and Settings UI. */
export const companionSettings = defineSettings({
  id: "companion",
  scope: "host",
  version: 1,
  schema: companionSettingsSchema,
});

export type CompanionSettings = z.output<typeof companionSettingsSchema>;

export const DEFAULT_COMPANION_SETTINGS: CompanionSettings = companionSettingsSchema.parse({});
