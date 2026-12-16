import { type PluginSurfaceProps, type SettingsState, useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import type { ZodType } from "zod";
import { clockTime, countdown, DAY_MS, HOUR_MS, MINUTE_MS } from "../shared/format";
import { companionSettings } from "../shared/settings";
import { displaySettings } from "../shared/usage";
import { styles, useNow } from "./ui";

/** Shown in a setting's choices, so local time appears in this device's own format. */
const EXAMPLE_RESET_MS = 4 * DAY_MS + 9 * HOUR_MS;

type ReadySettings<Schema extends ZodType> = Extract<SettingsState<Schema>, { status: "ready" }>;

/** Handles loading, read errors, and invalid-document recovery once for any settings document. */
function SettingsGate<Schema extends ZodType>({
  theme,
  title,
  settings,
  children,
}: Pick<PluginSurfaceProps, "theme"> & {
  title: string;
  settings: SettingsState<Schema>;
  children: (ready: ReadySettings<Schema>) => ReactNode;
}) {
  const s = styles(theme);
  if (settings.status === "loading") return <Text style={s.muted}>Loading…</Text>;
  if (settings.status === "error") return <Text style={s.problem}>{settings.error}</Text>;
  if (settings.status === "invalid") {
    return (
      <SettingsSection title={title}>
        <SettingsCard>
          <SettingsAction
            label="The saved settings cannot be read"
            hint={settings.error}
            error={settings.saveError}
            actionLabel="Reset"
            disabled={settings.saving}
            onPress={() => void settings.reset()}
          />
        </SettingsCard>
      </SettingsSection>
    );
  }
  return <>{children(settings)}</>;
}

function DisplaySection({ theme }: Pick<PluginSurfaceProps, "theme">) {
  const settings = useSettings(displaySettings);
  const now = useNow(MINUTE_MS);
  return (
    <SettingsGate theme={theme} title="Display" settings={settings}>
      {(ready) => (
        <SettingsSection title="Display">
          <SettingsCard>
            <SettingsSelect
              label="Reset times"
              hint="How account cards on this device show when a limit resets, in its time zone."
              value={ready.values.resetTimes}
              options={[
                { value: "countdown", label: `Time left, like ${countdown(EXAMPLE_RESET_MS)}` },
                { value: "clock", label: `Local time, like ${clockTime(now + EXAMPLE_RESET_MS, now)}` },
              ]}
              error={ready.saveError}
              disabled={ready.saving}
              onValueChange={(resetTimes) => void ready.save({ ...ready.values, resetTimes }, ready.revision)}
            />
          </SettingsCard>
        </SettingsSection>
      )}
    </SettingsGate>
  );
}

function HostSections({ theme }: Pick<PluginSurfaceProps, "theme">) {
  const settings = useSettings(companionSettings);
  return (
    <SettingsGate theme={theme} title="Companion" settings={settings}>
      {(ready) => {
        const { values, revision, saving, saveError } = ready;
        const saveNotifications = (patch: Partial<typeof values.notifications>) =>
          void ready.save({ ...values, notifications: { ...values.notifications, ...patch } }, revision);
        return (
          <>
            <SettingsSection title="Agent tools">
              <SettingsCard>
                <SettingsSwitch
                  label="Ranked account usage tool"
                  hint="Exposes one compact read-only tool (account_usage) so agents can inspect ranked account quota without running shell commands. Applies to newly opened sessions."
                  value={values.usageAgentTool}
                  error={saveError}
                  disabled={saving}
                  onValueChange={(usageAgentTool) => void ready.save({ ...values, usageAgentTool }, revision)}
                />
              </SettingsCard>
            </SettingsSection>
            <SettingsSection title="Notifications">
              <SettingsCard>
                <SettingsSwitch
                  label="Usage alerts"
                  hint="Notify when weekly quota is about to reset unused, hits 100%, or a banked full reset can unlock an account."
                  value={values.notifications.usage}
                  error={saveError}
                  disabled={saving}
                  onValueChange={(usage) => saveNotifications({ usage })}
                />
                <SettingsSwitch
                  label="Pull request alerts"
                  hint="Notify when a pull request newly needs your reply, review, re-review, merge, or has failing checks."
                  value={values.notifications.pullRequests}
                  error={saveError}
                  disabled={saving}
                  onValueChange={(pullRequests) => saveNotifications({ pullRequests })}
                />
                <SettingsSwitch
                  label="System alerts"
                  hint="Notify when a filesystem fills up or sustained memory or storage pressure crosses its alert threshold."
                  value={values.notifications.system}
                  error={saveError}
                  disabled={saving}
                  onValueChange={(system) => saveNotifications({ system })}
                />
              </SettingsCard>
            </SettingsSection>
          </>
        );
      }}
    </SettingsGate>
  );
}

/** Settings → Plugins → paseo-companion. Device display preferences plus host-wide tool and notification switches. */
export function UsageSettings({ theme }: PluginSurfaceProps) {
  return (
    <View style={{ gap: 16 }}>
      <DisplaySection theme={theme} />
      <HostSections theme={theme} />
    </View>
  );
}
