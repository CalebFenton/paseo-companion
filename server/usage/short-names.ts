/** The longest short name: about what fits beside a state in a footer chip. */
const MAX_LENGTH = 10;

/** The shortest name drawn from a domain or a trimmed local part that still reads as a word. */
const MIN_LENGTH = 3;

/** omp's default profile holds whatever was signed in first, so its name says nothing about the login. */
const DEFAULT_PROFILE = "default";

/** One login of a vendor: its email (or other label) and the omp profiles holding it. */
export interface Login {
  id: string;
  label: string;
  profiles: readonly string[];
}

interface Parts {
  login: Login;
  local: string;
  domain: string;
}

/** omp's profile name for a login it creates: the email lowercased, each run of other characters a dash. */
function slug(label: string): string {
  return label
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");
}

function split(login: Login): Parts {
  const at = login.label.lastIndexOf("@");
  if (at < 0) return { login, local: login.label, domain: "" };
  return { login, local: login.label.slice(0, at), domain: login.label.slice(at + 1).toLowerCase() };
}

function sharedPrefix(a: string, b: string): number {
  let length = 0;
  while (length < a.length && a[length] === b[length]) length += 1;
  return length;
}

/** "inboxmail.com" → "inbox", "examplelabs.com" → "example". */
function domainWord(domain: string): string {
  return (domain.split(".")[0] ?? "").replace(/(?:mail|labs)$/, "");
}

/** A profile the user named for this login alone: not the default, not omp's slug of the email, and holding no other login of the vendor. */
function renamedProfile({ login }: Parts, all: readonly Parts[]): string | null {
  const named = login.profiles.find(
    (profile) =>
      profile !== DEFAULT_PROFILE &&
      profile !== slug(login.label) &&
      all.every((other) => other.login === login || !other.login.profiles.includes(profile)),
  );
  return named === undefined ? null : named.slice(0, MAX_LENGTH);
}

/** Candidates (a) to (d) of `shortNames`, which need no other login's choice. */
function distinctName(parts: Parts, all: readonly Parts[]): string | null {
  const others = all.filter((other) => other !== parts);
  const { local, domain } = parts;
  const renamed = renamedProfile(parts, all);
  if (renamed !== null) return renamed;
  if (local.length <= MAX_LENGTH && others.every((other) => other.local !== local)) return local;
  const word = domainWord(domain);
  if (domain !== "" && word.length >= MIN_LENGTH && others.every((other) => domainWord(other.domain) !== domainWord(domain))) {
    return word.slice(0, MAX_LENGTH);
  }
  const prefix = Math.max(0, ...others.map((other) => sharedPrefix(local, other.local)));
  const rest = local.slice(prefix);
  return rest.length >= MIN_LENGTH ? rest.slice(0, MAX_LENGTH) : null;
}

/**
 * Short names, at most 10 characters, telling one vendor's logins apart, by login id. The first
 * candidate that works: (a) the omp profile name, where the user renamed it from the email's slug;
 * (b) the email's local part, when no other login has it and it fits; (c) the domain's first label
 * less a trailing "mail" or "labs", when no other login's domain gives the same and it has 3 or more
 * characters; (d) the local part less the longest prefix it shares with another's, when 3 or more
 * characters are left; (e) the local part, when no name chosen so far is the same; (f) the local
 * part's first 5 characters, "@", and the domain's initial. Logins are taken in label order, so the
 * names stay put as use order changes.
 */
export function shortNames(logins: readonly Login[]): Map<string, string> {
  const all = logins.toSorted((a, b) => a.label.localeCompare(b.label)).map((login) => split(login));
  const names = new Map<string, string>();
  const pending: Parts[] = [];
  for (const parts of all) {
    const name = distinctName(parts, all);
    if (name === null) pending.push(parts);
    else names.set(parts.login.id, name);
  }
  for (const { login, local, domain } of pending) {
    const whole = local.slice(0, MAX_LENGTH);
    const taken = [...names.values()].includes(whole);
    names.set(login.id, !taken || domain === "" ? whole : `${local.slice(0, 5)}@${domain[0] ?? ""}`);
  }
  return names;
}
