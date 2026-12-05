import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { clockTime, countdown, DAY_MS, HOUR_MS, MINUTE_MS } from "../shared/format";
import { displaySettings } from "../shared/usage";
import { styles, useNow } from "./ui";

/** Shown in a setting's choices, so local time appears in this device's own format. */
const EXAMPLE_RESET_MS = 4 * DAY_MS + 9 * HOUR_MS;

/** Settings → Plugins → this plugin → Usage. Kept on this device; each app chooses its own. */
export function UsageSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(displaySettings);
  const now = useNow(MINUTE_MS);
  const s = styles(theme);
  if (settings.status === "loading") return <Text style={s.muted}>Loading…</Text>;
  if (settings.status === "error") return <Text style={s.problem}>{settings.error}</Text>;
  if (settings.status === "invalid") {
    return (
      <SettingsSection title="Display">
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
  return (
    <SettingsSection title="Display">
      <SettingsCard>
        <SettingsSelect
          label="Reset times"
          hint="How account cards on this device show when a limit resets, in its time zone."
          value={settings.values.resetTimes}
          options={[
            { value: "countdown", label: `Time left, like ${countdown(EXAMPLE_RESET_MS)}` },
            { value: "clock", label: `Local time, like ${clockTime(now + EXAMPLE_RESET_MS, now)}` },
          ]}
          error={settings.saveError}
          disabled={settings.saving}
          onValueChange={(resetTimes) => void settings.save({ ...settings.values, resetTimes }, settings.revision)}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
