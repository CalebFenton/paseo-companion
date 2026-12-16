import { useSettings } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import { ago, clockTime, countdown, joinParts, MINUTE_MS, percent, plural } from "../shared/format";
import { displaySettings, type ResetTimes } from "../shared/settings";
import type { AccountView, WindowView } from "../shared/usage";
import { AccountMark } from "./account-mark";
import { Meter, styles, type Themed, TonedText, useNow } from "./ui";

const RESET_WORDING: Record<ResetTimes, (at: number, now: number) => string> = {
  countdown: (at, now) => countdown(at - now),
  clock: clockTime,
};

interface ResetWording {
  now: number;
  at: (time: number) => string;
  when: (time: number) => string;
}

/**
 * The time, moving every minute, and a reset worded as this device's setting asks: `at`, "2h" or
 * "Tue 2:40 PM"; `when`, the same within a sentence, "in 2h" or "Tue 2:40 PM".
 */
export function useResetWording(): ResetWording {
  const settings = useSettings(displaySettings);
  const resetTimes: ResetTimes = settings.status === "ready" ? settings.values.resetTimes : "countdown";
  const now = useNow(MINUTE_MS);
  const at = (time: number) => RESET_WORDING[resetTimes](time, now);
  const when = (time: number) => `${resetTimes === "countdown" ? "in " : ""}${at(time)}`;
  return { now, at, when };
}

/** A reading older than this says how old it is: live ones are a few minutes old at most. */
const STALE_MS = 10 * MINUTE_MS;

/** A window's share used, with how far through the window it is. */
export function WindowMeter({ theme, window, now, ...meter }: Themed & { window: WindowView; now: number; height?: number }) {
  const elapsed =
    window.resetsAt !== null && window.durationMs !== null && window.durationMs > 0
      ? 1 - (window.resetsAt - now) / window.durationMs
      : null;
  return (
    <Meter
      theme={theme}
      fraction={window.usedPct / 100}
      tone={window.tone}
      accent={window.outlook === "unused"}
      elapsed={elapsed}
      {...meter}
    />
  );
}

/** The omp profiles holding a login, or that only Paseo reads it. */
export function ProfilesLine({ theme, profiles }: Themed & { profiles: readonly string[] }) {
  return <Text style={styles(theme).muted}>{profiles.length > 0 ? `Profiles: ${profiles.join(", ")}` : "Read by Paseo"}</Text>;
}

function resetsSuffix(resetsAt: number | null, at: ResetWording["at"]): string {
  return resetsAt === null ? "" : ` · resets ${at(resetsAt)}`;
}

/** A limit's name, then its value and when it resets. */
function LimitHeading({ theme, label, detail }: Themed & { label: string; detail: string }) {
  const s = styles(theme);
  return (
    <View style={s.row}>
      <Text style={{ ...s.text, flexShrink: 1 }} numberOfLines={1}>
        {label}
      </Text>
      <Text style={s.muted}>{detail}</Text>
    </View>
  );
}

/** The account's mark and heading, then its login and how old the reading is. */
function CardTitle({ theme, account, stale }: Themed & { account: AccountView; stale: string | null }) {
  const s = styles(theme);
  return (
    <View style={{ gap: 2 }}>
      <View style={s.label}>
        <AccountMark theme={theme} account={account} />
        <Text style={{ ...s.strong, flexShrink: 1 }} numberOfLines={1}>
          {account.heading}
        </Text>
      </View>
      <Text style={s.muted} numberOfLines={1}>
        {joinParts([account.label, stale])}
      </Text>
    </View>
  );
}

/** A weekly limit with its meter, and where it is headed. */
function WeeklyLimit({ theme, window, wording }: Themed & { window: WindowView; wording: ResetWording }) {
  const { now, at, when } = wording;
  return (
    <View style={{ gap: 4 }}>
      <LimitHeading theme={theme} label={window.label} detail={`${percent(window.usedPct)}${resetsSuffix(window.resetsAt, at)}`} />
      <WindowMeter theme={theme} window={window} now={now} />
      {window.outlook === "unused" && window.resetsAt !== null ? (
        <TonedText theme={theme} tone="ok" accent>
          {`↓ ${percent(100 - window.usedPct)} resets unused ${when(window.resetsAt)} · use this account first`}
        </TonedText>
      ) : null}
      {window.outlook === "runsOut" && window.runsOutAt !== null ? (
        <TonedText theme={theme} tone="warning">
          {`↑ runs out ${when(window.runsOutAt)} at this pace`}
        </TonedText>
      ) : null}
    </View>
  );
}

/** A full reset to redeem now, then the banked resets by what they clear. */
function BankedResets({ theme, account, wording }: Themed & { account: AccountView; wording: ResetWording }) {
  const { at, when } = wording;
  return (
    <>
      {account.redeem ? (
        <TonedText theme={theme} tone="ok" accent>
          {`⟲ Full, back ${when(account.redeem.backAt)}. A banked full reset unlocks it now.`}
        </TonedText>
      ) : null}
      {account.resets.map(({ scope, count, usable, expiresAt, tone }) => (
        <TonedText key={scope} theme={theme} tone={tone}>
          {joinParts([
            `⟲ ${plural(count, `${scope} reset`)} banked`,
            usable < count ? `${usable} usable now` : null,
            expiresAt === null ? null : `next expires ${at(expiresAt)}`,
          ])}
        </TonedText>
      ))}
    </>
  );
}

/**
 * The account's weekly limits, with where each is headed, then its balances; its shorter and
 * per-model limits as one muted line each; then its banked resets, by what they clear.
 */
export function AccountCard({
  account,
  theme,
  named = true,
}: Themed & {
  account: AccountView;
  /** False under a row that already names the account. */
  named?: boolean;
}) {
  const wording = useResetWording();
  const { now, at } = wording;
  const s = styles(theme);
  const stale = account.fetchedAt !== null && now - account.fetchedAt > STALE_MS ? `as of ${ago(now - account.fetchedAt)}` : null;
  return (
    <View style={{ gap: 10 }}>
      {named ? <CardTitle theme={theme} account={account} stale={stale} /> : null}
      {!named && stale ? <Text style={s.muted}>{`Reading ${stale}`}</Text> : null}
      {account.problem ? <Text style={s.problem}>{account.problem}</Text> : null}
      {account.windows
        .filter((window) => window.weekly)
        .map((window) => (
          <WeeklyLimit key={window.id} theme={theme} window={window} wording={wording} />
        ))}
      {account.balances.map((balance) => (
        <View key={balance.id} style={{ gap: 4 }}>
          <LimitHeading theme={theme} label={balance.label} detail={`${balance.text}${resetsSuffix(balance.resetsAt, at)}`} />
          {balance.usedPct === null ? null : <Meter theme={theme} fraction={balance.usedPct / 100} tone={balance.tone} />}
        </View>
      ))}
      {account.windows
        .filter((window) => !window.weekly)
        .map((window) => (
          <TonedText key={window.id} theme={theme} tone={window.outlook === "reached" ? "danger" : "ok"}>
            {`${window.label} ${percent(window.usedPct)}${resetsSuffix(window.resetsAt, at)}`}
          </TonedText>
        ))}
      <BankedResets theme={theme} account={account} wording={wording} />
      {account.plan ? <Text style={s.muted}>Plan: {account.plan}</Text> : null}
      <ProfilesLine theme={theme} profiles={account.profiles} />
    </View>
  );
}
