import { expect, it } from "vitest";
import { type Login, shortNames } from "./short-names";

/** Logins held by omp's default profile or a profile omp named after the email, as `omp --profile` creates them. */
function logins(labels: readonly string[], renamed: Record<string, string> = {}): Login[] {
  return labels.map((label) => ({ id: label, label, profiles: [renamed[label] ?? label.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")] }));
}

function named(list: readonly Login[]): Record<string, string | undefined> {
  const names = shortNames(list);
  return Object.fromEntries(list.map(({ id }) => [id, names.get(id)]));
}

// The shapes of one owner's seven logins of a vendor: unique short locals, a shared local, a long
// local sharing a prefix, a free-mail domain, and a "…mail" and "…labs" domain of their own.
const ANALOGUE = [
  "cloud@acme.dev",
  "zipline@gmail.com",
  "quartzbeam@acme.dev",
  "alexwmorgan@inboxmail.com",
  "alex@examplelabs.com",
  "alexqmorgan@gmail.com",
  "alex@acme.dev",
];

it("tells apart one vendor's logins by local part, domain, the rest after a shared prefix, then the local part once", () => {
  expect(named(logins(ANALOGUE))).toStrictEqual({
    "cloud@acme.dev": "cloud",
    "zipline@gmail.com": "zipline",
    "quartzbeam@acme.dev": "quartzbeam",
    "alexwmorgan@inboxmail.com": "inbox",
    "alex@examplelabs.com": "example",
    "alexqmorgan@gmail.com": "qmorgan",
    "alex@acme.dev": "alex",
  });
});

it("takes the name the user gave the login's profile, but not one shared with another login or the default", () => {
  const list = logins(ANALOGUE, { "alex@acme.dev": "workhorse-account" });
  list.push(
    { id: "pair-a", label: "pair@north.dev", profiles: ["default", "pairs"] },
    { id: "pair-b", label: "pair@south.dev", profiles: ["pairs"] },
  );
  const names = named(list);
  expect(names["alex@acme.dev"]).toBe("workhorse-");
  expect([names["pair-a"], names["pair-b"]]).toStrictEqual(["north", "south"]);
});

it("falls back to the local part's start and the domain's initial when the local part is taken", () => {
  expect(named(logins(["sam@acme.org", "sam@acme.dev"]))).toStrictEqual({ "sam@acme.org": "sam@a", "sam@acme.dev": "sam" });
});
