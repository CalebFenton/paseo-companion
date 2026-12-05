import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFeed } from "./feed";

type TestContext<Event> = { signal: AbortSignal; push: (event: Event) => Promise<void> };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createFeed", () => {
  it("retries pushing the same event after a failed push and deduplicates once delivered", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const pushed: number[] = [];
    const push = vi
      .fn<(event: { value: number }) => Promise<void>>()
      .mockRejectedValueOnce(new Error("transient send error"))
      .mockImplementation((event) => {
        pushed.push(event.value);
        return Promise.resolve();
      });
    const controller = new AbortController();
    const feed = createFeed<undefined, { value: number }, TestContext<{ value: number }>>("test.feed", () => ({ value: 1 }));
    feed.handle(undefined, { signal: controller.signal, push });
    await sleep(0);
    expect(pushed).toEqual([]);

    // Next publish retries the same payload because the failed push did not advance `sent`.
    feed.publish();
    await sleep(0);
    expect(pushed).toEqual([1]);

    // A further publish with no change is deduplicated.
    feed.publish();
    await sleep(0);
    expect(pushed).toEqual([1]);
    controller.abort();
  });

  it("ignores subscribers whose signal is already aborted", async () => {
    const compute = vi.fn<() => number>(() => 1);
    const feed = createFeed<undefined, number, TestContext<number>>("test.feed", compute);
    const controller = new AbortController();
    controller.abort();
    feed.handle(undefined, { signal: controller.signal, push: () => Promise.resolve() });
    feed.publish();
    await sleep(0);
    expect(compute).not.toHaveBeenCalled();
  });

  it("coalesces a burst of publishes during a slow compute into one trailing recompute", async () => {
    let version = 1;
    const gate = Promise.withResolvers<void>();
    const pushed: number[] = [];
    const compute = vi
      .fn<() => Promise<number>>()
      .mockImplementationOnce(async () => {
        await gate.promise;
        return version;
      })
      .mockImplementation(() => Promise.resolve(version));
    const controller = new AbortController();
    const feed = createFeed<undefined, number, TestContext<number>>("test.feed", compute);
    feed.handle(undefined, {
      signal: controller.signal,
      push: (event) => {
        pushed.push(event);
        return Promise.resolve();
      },
    });
    version = 2;
    feed.publish();
    version = 3;
    feed.publish();
    version = 4;
    feed.publish();

    gate.resolve();
    await sleep(0);
    // Initial run + one coalesced trailing run (never one per intermediate publish).
    expect(compute).toHaveBeenCalledTimes(2);
    expect(pushed).toEqual([4]);
    controller.abort();
  });
});
