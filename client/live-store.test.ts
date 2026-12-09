import type { PluginSubscribeOptions, PluginSubscriptionHandle } from "@getpaseo/plugin/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLiveStore } from "./live-store";
import { createSystemStore } from "./system-store";

interface MockSub {
  input: unknown;
  options: PluginSubscribeOptions | undefined;
  closed: boolean;
}

function makeHandle(sub: MockSub): PluginSubscriptionHandle {
  const ready = Promise.withResolvers<void>();
  const close = () => {
    sub.closed = true;
  };
  return Object.assign(close, {
    ready: ready.promise,
    release: async () => {
      close();
    },
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createLiveStore", () => {
  it("resubscribes only when the derived input changes and cancels pending retries on dispose", () => {
    vi.useFakeTimers();
    const subs: MockSub[] = [];
    const live = createLiveStore<string, { key: string }, { key: string; unrelated: number }>({
      extra: { key: "a", unrelated: 0 },
      input: ({ key }) => ({ key }),
      subscribe: (input, _onEvent, options) => {
        const sub: MockSub = { input, options, closed: false };
        subs.push(sub);
        return makeHandle(sub);
      },
    });
    expect(subs).toHaveLength(1);
    expect(subs[0]?.input).toStrictEqual({ key: "a" });

    // Unrelated state change does not reopen the subscription.
    live.update({ unrelated: 1 });
    expect(subs).toHaveLength(1);

    // Input change closes the old subscription and opens a new one.
    live.update({ key: "b" });
    expect(subs[0]?.closed).toBe(true);
    expect(subs).toHaveLength(2);
    expect(subs[1]?.input).toStrictEqual({ key: "b" });

    // Closing schedules a reconnect; disposing cancels that timer so no reconnect fires.
    subs[1]?.options?.onClosed?.({ error: new Error("daemon reloaded") });
    expect(live.store.getState().error).toBe("daemon reloaded");
    live.store.dispose();
    vi.advanceTimersByTime(10_000);
    expect(subs).toHaveLength(2);
  });

  it("ignores overlapping refreshes and clears refreshing on error", async () => {
    const pending = Promise.withResolvers<string>();
    let reads = 0;
    const live = createLiveStore<string, { id: number }>({
      extra: {},
      input: () => ({ id: 1 }),
      subscribe: (input, _onEvent, options) => makeHandle({ input, options, closed: false }),
    });
    const read = async () => {
      reads += 1;
      return pending.promise;
    };
    live.refreshWith(read);
    live.refreshWith(read);
    expect(reads).toBe(1);
    expect(live.store.getState().refreshing).toBe(true);

    pending.reject(new Error("read failed"));
    await vi.waitFor(() => {
      expect(live.store.getState().refreshing).toBe(false);
    });
    expect(live.store.getState().error).toBe("read failed");
    live.store.dispose();
  });
});

describe("createSystemStore", () => {
  it("treats double-closing a screen watch as a no-op so sibling screens keep their bar count", () => {
    const inputs: unknown[] = [];
    const store = createSystemStore({
      subscribe: (_def, input, _onEvent, options) => {
        inputs.push(input);
        return makeHandle({ input, options, closed: false });
      },
    });
    const closeSmall = store.watch(60);
    const closeWide = store.watch(120);
    expect(inputs.at(-1)).toStrictEqual({ history: { range: "1h", bars: 120 } });

    closeSmall();
    closeSmall();
    // Double-closing the 60-bar watch must not splice out the remaining 120-bar watch.
    expect(store.getState().screens).toStrictEqual([120]);
    expect(inputs.at(-1)).toStrictEqual({ history: { range: "1h", bars: 120 } });

    closeWide();
    expect(store.getState().screens).toStrictEqual([]);
    expect(inputs.at(-1)).toStrictEqual({ history: null });
    store.dispose();
  });
});
