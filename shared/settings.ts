import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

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
