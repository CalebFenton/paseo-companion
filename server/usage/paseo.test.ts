import { expect, it } from "vitest";
import { readPaseoAccounts } from "./paseo";
import { accountOutlook } from "./weekly";

it("takes a reset at or before the read for no reset time, so an unused pool is not about to reset unused", () => {
  const readAt = "2026-11-26T12:00:00Z";
  const listed = {
    providers: [
      {
        providerId: "antigravity",
        displayName: "Antigravity",
        status: "available",
        fetchedAt: readAt,
        // As Antigravity reports a pool nobody has used this week.
        windows: [
          {
            id: "3p-weekly",
            label: "Claude and GPT · Weekly",
            summary: true,
            usedPct: 0,
            resetsAt: "1970-01-01T00:00:00Z",
            durationSeconds: 604_800,
          },
          {
            id: "gemini-weekly",
            label: "Gemini · Weekly",
            summary: true,
            usedPct: 14,
            resetsAt: "2026-12-03T09:16:30Z",
            durationSeconds: 604_800,
          },
        ],
        balances: [],
      },
    ],
  };
  const accounts = readPaseoAccounts(listed, () => false, Date.parse(readAt));
  expect(accounts.flatMap((account) => account.windows.map((window) => window.resetsAt))).toStrictEqual([
    null,
    Date.parse("2026-12-03T09:16:30Z"),
  ]);
  expect(accounts.map((account) => accountOutlook(account, Date.parse(readAt)))).toStrictEqual(["onTrack"]);
});
