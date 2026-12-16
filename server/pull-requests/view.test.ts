import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { assess } from "./attention";
import { foundQueries, type PullRequest, pullRequestQueries } from "./github";
import { buildPullRequestsView, type PullRequestsInput } from "./view";
import { type Checkout, planWorkspaces, type WorkspacePlan } from "./workspaces";

/** Paseo's workspaces and projects, git's checkouts, and gh's answers, in the shapes they arrive in; see the scenarios each pull request title names. */
const input = z
  .object({
    workspaces: z.unknown(),
    projects: z.unknown(),
    checkouts: z.record(z.string(), z.object({ head: z.string(), branch: z.string().nullable() }) satisfies z.ZodType<Checkout>),
    answers: z.record(z.string(), z.unknown()),
    now: z.number(),
  })
  .parse(JSON.parse(readFileSync(new URL("../../fixtures/pull-requests.input.json", import.meta.url), "utf8")));
const plan = planWorkspaces(input.workspaces, input.projects);

/** An open pull request of the viewer's in acme/app into its default branch, with nothing on it yet; `fields` override. */
const pullRequest = (number: number, fields: Partial<PullRequest> = {}): PullRequest => ({
  stack: null,
  state: "OPEN",
  url: `https://github.com/acme/app/pull/${number}`,
  number,
  title: `Change ${number}`,
  createdAt: "2026-11-01T00:00:00Z",
  repository: { nameWithOwner: "acme/app", viewerPermission: "WRITE", defaultBranchRef: { name: "main" } },
  baseRefName: "main",
  baseRef: null,
  headRefName: `change-${number}`,
  headRefOid: `head${number}`,
  isCrossRepository: false,
  isDraft: false,
  mergeStateStatus: "BLOCKED",
  reviewDecision: null,
  latestOpinionatedReviews: { nodes: [] },
  viewerDidAuthor: true,
  author: { __typename: "User", login: "me" },
  viewerLatestReview: null,
  viewerLatestReviewRequest: null,
  reviewRequested: { nodes: [] },
  timelineItems: { nodes: [] },
  commits: { nodes: [] },
  reviewRequests: { nodes: [] },
  reviewThreads: { nodes: [] },
  ...fields,
});

function baseRefTo(target: number) {
  return {
    refUpdateRule: null,
    rules: { totalCount: 0 },
    associatedPullRequests: { nodes: [{ number: target, state: "OPEN" }] },
  };
}

describe("buildPullRequestsView", () => {
  it("turns raw Paseo, git, and GitHub answers into the view", async () => {
    // The fixture answers exactly what the plan asks: the searches and the workspace batches, then
    // the batches of pull requests the searches found, and checkouts of these workspaces.
    const { searches, workspaces } = pullRequestQueries(plan.refs, true);
    expect([...searches, ...workspaces, ...foundQueries(input.answers, plan.refs, true)].map(({ id }) => id)).toStrictEqual(
      Object.keys(input.answers),
    );
    expect(plan.unmatched.map(({ id }) => id)).toStrictEqual(expect.arrayContaining(Object.keys(input.checkouts)));
    await expect(
      `${JSON.stringify(buildPullRequestsView({ plan, checkouts: input.checkouts, answers: input.answers, now: input.now }), null, 2)}\n`,
    ).toMatchFileSnapshot("../../fixtures/pull-requests.view.json");
  });

  it("fails when GitHub answered nothing", () => {
    expect(
      buildPullRequestsView({
        plan,
        checkouts: input.checkouts,
        now: input.now,
        answers: { reviewRequests: { error: "gh is not on the daemon's PATH" }, "workspaces-0": { error: "gh: HTTP 502" } },
      }),
    ).toStrictEqual({ failure: "Review requests: gh is not on the daemon's PATH; Workspace pull requests: gh: HTTP 502" });
  });
});

describe("attention", () => {
  const now = Date.parse("2026-11-20T12:00:00Z");
  const viewer = { login: "me" };
  const noPlan: WorkspacePlan = { workspaces: [], refs: [], unmatched: [], projects: new Map(), projectIds: new Map(), directories: [] };

  /** The view for `answers` to the searches, which found nothing unless they say otherwise. */
  const viewOf = (asked: Pick<PullRequestsInput, "plan" | "answers">) => {
    const read = buildPullRequestsView({
      plan: asked.plan,
      checkouts: {},
      now,
      answers: {
        reviewRequests: { data: { viewer, reviewRequests: { nodes: [] } } },
        authored: { data: { viewer, authored: { nodes: [] } } },
        ...asked.answers,
      },
    });
    if ("failure" in read) throw new Error(read.failure);
    return read.view;
  };

  it("offers only the highest landable layer of a native stack, which lands the ones below it", () => {
    // Layers 1 and 2 would merge, layer 3 is blocked: merging 2 lands 1, so 1 is not offered and 3 waits.
    const states = { 1: "CLEAN", 2: "CLEAN", 3: "BLOCKED" };
    const stack = {
      entries: {
        nodes: Object.entries(states).map(([number, mergeStateStatus]) => ({
          position: Number(number),
          pullRequest: { number: Number(number), state: "OPEN", isDraft: false, mergeStateStatus },
        })),
      },
    };
    const layer = (number: 1 | 2 | 3) =>
      pullRequest(number, {
        stack,
        mergeStateStatus: states[number],
        reviewDecision: "APPROVED",
        latestOpinionatedReviews: { nodes: [{ state: "APPROVED", viewerDidAuthor: false }] },
      });
    const view = viewOf({
      plan: {
        ...noPlan,
        workspaces: [1, 2, 3].map((number) => ({ id: `w${number}`, name: `layer ${number}`, ref: number - 1 })),
        refs: [1, 2, 3].map((number) => ({ owner: "acme", repo: "app", number })),
      },
      answers: {
        "workspaces-0": { data: { viewer, p0: { pullRequest: layer(1) }, p1: { pullRequest: layer(2) }, p2: { pullRequest: layer(3) } } },
      },
    });

    expect(view.sections.map(({ id, rows }) => [id, rows.map(({ subtitle, approval }) => [subtitle, approval])])).toStrictEqual([
      ["merge", [["approved · lands ↓#1 · #2", "ready"]]],
      ["approved", [["waiting on required checks or reviews · #3", "approved"]]],
      ["waiting", [["approved · #1", "approved"]]],
    ]);
    expect(view.groups.map(({ id, segments }) => [id, segments.map(({ label }) => label)])).toStrictEqual([
      ["mine", ["1 ready to merge", "1 approved but can't merge yet"]],
    ]);
    expect(view.compact).toStrictEqual([{ text: "2 mine", tone: "warning" }]);
  });

  it("folds bots' review requests and sets others' approved ones apart from what needs the viewer", () => {
    const requests = [
      pullRequest(11, { viewerDidAuthor: false, author: { __typename: "User", login: "carol" }, createdAt: "2026-11-10T00:00:00Z" }),
      pullRequest(12, { viewerDidAuthor: false, author: { __typename: "Bot", login: "dependabot" }, createdAt: "2026-11-05T00:00:00Z" }),
      pullRequest(13, { viewerDidAuthor: false, author: { __typename: "Bot", login: "renovate" }, createdAt: "2026-11-08T00:00:00Z" }),
      pullRequest(14, { viewerDidAuthor: false, author: { __typename: "User", login: "dave" }, reviewDecision: "APPROVED" }),
    ];
    const view = viewOf({
      plan: noPlan,
      answers: {
        reviewRequests: { data: { viewer, reviewRequests: { nodes: requests.map(({ number }) => ({ id: `PR_${number}` })) } } },
        "reviewRequests-0": { data: { nodes: requests } },
      },
    });

    expect(view.sections.map(({ id, rows }) => [id, rows.map(({ subtitle }) => subtitle)])).toStrictEqual([
      ["review", ["waiting 10d · by carol · app#11"]],
      ["optional", ["waiting 19d · by dave · app#14"]],
    ]);
    expect(view.sections.map(({ folded }) => folded)).toStrictEqual([
      {
        title: "2 bot updates",
        rows: [
          expect.objectContaining({ subtitle: "waiting 15d · by dependabot · app#12" }),
          expect.objectContaining({ subtitle: "waiting 12d · by renovate · app#13" }),
        ],
      },
      null,
    ]);
    expect(view.groups.map(({ id, segments }) => [id, segments.map(({ label }) => label)])).toStrictEqual([["theirs", ["3 to review"]]]);
    expect(view.summary).toBe("3 pull requests need you · 1 approved without you");
  });

  it("ignores bot comments and malformed commit dates when computing author feedback", () => {
    const pr = pullRequest(10, {
      commits: {
        nodes: [
          { commit: { committedDate: "not-a-date", statusCheckRollup: null } },
          { commit: { committedDate: "2026-11-02T00:00:00Z", statusCheckRollup: null } },
        ],
      },
      timelineItems: {
        nodes: [
          {
            __typename: "IssueComment",
            createdAt: "2026-11-03T00:00:00Z",
            viewerDidAuthor: false,
            author: { __typename: "Bot", login: "codecov" },
          },
          {
            __typename: "IssueComment",
            createdAt: "2026-11-03T01:00:00Z",
            viewerDidAuthor: false,
            author: { __typename: "User", login: "carol" },
          },
          {
            __typename: "PullRequestReview",
            state: "CHANGES_REQUESTED",
            submittedAt: "2026-11-03T02:00:00Z",
            viewerDidAuthor: false,
            author: { __typename: "User", login: "dave" },
          },
        ],
      },
      reviewThreads: {
        nodes: [
          { isResolved: false, comments: { nodes: [{ viewerDidAuthor: false }] } },
          { isResolved: false, comments: { nodes: [{ viewerDidAuthor: true }] } },
          { isResolved: true, comments: { nodes: [{ viewerDidAuthor: false }] } },
        ],
      },
    });
    const [assessed] = assess("me", [{ workspace: { id: "w1", name: "pr-10" }, pr }], [], []);
    expect(assessed?.attention).toStrictEqual({ kind: "respond", openThreads: 1, newReviews: 1, newComments: 1 });
  });

  it("distinguishes review, quiet reviewed, and rereview triggers for someone else's PR", () => {
    const unreviewed = pullRequest(20, { viewerDidAuthor: false, author: { __typename: "User", login: "carol" } });
    const quietReviewed = pullRequest(21, {
      viewerDidAuthor: false,
      author: { __typename: "User", login: "carol" },
      viewerLatestReview: { state: "COMMENTED", submittedAt: "2026-11-05T00:00:00Z", commit: { oid: "head21" } },
    });
    const changed = pullRequest(22, {
      viewerDidAuthor: false,
      author: { __typename: "User", login: "carol" },
      viewerLatestReview: { state: "COMMENTED", submittedAt: "2026-11-05T00:00:00Z", commit: { oid: "old-oid" } },
      timelineItems: {
        nodes: [
          {
            __typename: "IssueComment",
            createdAt: "2026-11-06T00:00:00Z",
            viewerDidAuthor: false,
            author: { __typename: "User", login: "carol" },
          },
        ],
      },
    });
    const assessed = assess(
      "me",
      [{ workspace: { id: "w21", name: "pr-21" }, pr: quietReviewed }],
      [],
      [
        { workspace: null, pr: unreviewed },
        { workspace: null, pr: changed },
      ],
    );
    expect(assessed.map(({ pr, attention }) => [pr.number, attention])).toStrictEqual([
      [21, null],
      [20, { kind: "review" }],
      [22, { kind: "rereview", newCommits: true, authorReplies: 1, requested: true }],
    ]);
  });

  it("marks untracked and unasked authored PRs as stuck, while drafts are never unasked", () => {
    const readyUnasked = pullRequest(30, { isDraft: false });
    const draftUntracked = pullRequest(31, { isDraft: true });
    const draftTracked = pullRequest(32, { isDraft: true });
    const assessed = assess(
      "me",
      [
        { workspace: { id: "w30", name: "pr-30" }, pr: readyUnasked },
        { workspace: { id: "w32", name: "pr-32" }, pr: draftTracked },
      ],
      [{ workspace: null, pr: draftUntracked }],
      [],
    );
    expect(assessed.map(({ pr, attention }) => [pr.number, attention])).toStrictEqual([
      [30, { kind: "stuck", untracked: false, unasked: true, draft: false }],
      [32, null],
      [31, { kind: "stuck", untracked: true, unasked: false, draft: true }],
    ]);
  });

  it("terminates cleanly when baseRef relationships form a cycle", () => {
    const first = pullRequest(40, { baseRefName: "change-41", baseRef: baseRefTo(41) });
    const second = pullRequest(41, { baseRefName: "change-40", baseRef: baseRefTo(40) });
    const assessed = assess(
      "me",
      [
        { workspace: { id: "w40", name: "pr-40" }, pr: first },
        { workspace: { id: "w41", name: "pr-41" }, pr: second },
      ],
      [],
      [],
    );
    expect(assessed.map(({ pr }) => pr.number)).toStrictEqual([40, 41]);
  });
});
