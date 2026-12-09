import { describe, expect, it, vi } from "vitest";
import { bindAgents, profileForProvider } from "./agents";

describe("profileForProvider", () => {
  it("inherits env from base omp up through child providers and returns null for non-omp or cyclic chains", () => {
    const providers = {
      omp: { env: { OMP_PROFILE: "base" } },
      "omp-work": { extends: "omp", env: { OMP_PROFILE: "work" } },
      "omp-sub": { extends: "omp-work" },
      claude: { env: { OMP_PROFILE: "ignored" } },
      loopA: { extends: "loopB" },
      loopB: { extends: "loopA" },
    };
    expect(profileForProvider("omp", providers, {})).toBe("base");
    expect(profileForProvider("omp-work", providers, { OMP_PROFILE: "daemon" })).toBe("work");
    expect(profileForProvider("omp-sub", providers, {})).toBe("work");
    expect(profileForProvider("claude", providers, {})).toBeNull();
    expect(profileForProvider("loopA", providers, {})).toBeNull();
  });
});

describe("bindAgents", () => {
  it("binds sole provider logins directly and resolves multi-login profiles via session pins", () => {
    const pinnedIdentity = vi.fn<(profile: string, provider: string, sessionId: string) => string | null>(() => "email:B@ACME.DEV|org:o2");
    const providers = { "omp-work": { extends: "omp", env: { OMP_PROFILE: "work" } } };
    const logins = {
      work: [
        { provider: "openai-codex", email: "only@acme.dev", account: "acc-codex" },
        { provider: "anthropic", email: "a@acme.dev", orgId: "o1", account: "acc-a" },
        { provider: "anthropic", email: "b@acme.dev", orgId: "o2", account: "acc-b" },
      ],
    };
    const bound = bindAgents(
      {
        agents: [
          { agentId: "ag-sole", provider: "omp-work", model: "openai-codex/gpt-5", sessionId: "s-sole" },
          { agentId: "ag-multi", provider: "omp-work", model: "anthropic/claude-opus", sessionId: "s-multi" },
          { agentId: "ag-nopin", provider: "omp-work", model: "anthropic/claude-opus", sessionId: null },
        ],
        providers,
        env: {},
        pinnedIdentity,
      },
      logins,
    );
    expect(bound).toStrictEqual({ "ag-sole": "acc-codex", "ag-multi": "acc-b" });
    expect(pinnedIdentity).toHaveBeenCalledTimes(1);
    expect(pinnedIdentity).toHaveBeenCalledWith("work", "anthropic", "s-multi");
  });
});
