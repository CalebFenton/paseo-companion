import type { PluginSubscriptionContext } from "@getpaseo/plugin/server";

type FeedContext<Event> = Pick<PluginSubscriptionContext<Event>, "signal" | "push">;

interface Subscriber<Input, Event, Context extends FeedContext<Event>> {
  input: Input;
  context: Context;
  /** The last event pushed, as JSON, so an unchanged view is not sent again. */
  sent: string | null;
  running: boolean;
  /** Another publish arrived while a compute/push was in flight; coalesced to one trailing run. */
  dirty: boolean;
}

/**
 * The subscribers to one plugin subscription. Each gets what `compute` makes of its own input on
 * subscribing, then on every `publish` that changed it, with its own context, the same one each time.
 * A failed compute or push leaves `sent` untouched so the next publish retries.
 */
export function createFeed<Input, Event, Context extends FeedContext<Event> = PluginSubscriptionContext<Event>>(
  name: string,
  compute: (input: Input, context: NoInfer<Context>) => Event | Promise<Event>,
) {
  const subscribers = new Set<Subscriber<Input, Event, Context>>();

  // Helper prevents control-flow narrowing of `signal.aborted` across `await`, since abort fires asynchronously.
  const isAborted = (subscriber: Subscriber<Input, Event, Context>) => subscriber.context.signal.aborted;

  /** Computes and pushes one event; false when the subscriber went away while it computed. */
  const deliver = async (subscriber: Subscriber<Input, Event, Context>): Promise<boolean> => {
    try {
      const event = await compute(subscriber.input, subscriber.context);
      if (isAborted(subscriber)) return false;
      const json = JSON.stringify(event);
      if (json === subscriber.sent) return true;
      await subscriber.context.push(event);
      subscriber.sent = json;
    } catch (error) {
      console.error(`${name}: computing an event failed`, error);
    }
    return true;
  };

  const pump = async (subscriber: Subscriber<Input, Event, Context>): Promise<void> => {
    subscriber.running = true;
    try {
      while (subscriber.dirty && !isAborted(subscriber)) {
        subscriber.dirty = false;
        // oxlint-disable-next-line eslint/no-await-in-loop -- serializes delivery per subscriber, so a slow compute cannot land after a newer one
        if (!(await deliver(subscriber))) return;
      }
    } finally {
      subscriber.running = false;
    }
  };

  const send = (subscriber: Subscriber<Input, Event, Context>) => {
    if (subscriber.context.signal.aborted) return;
    subscriber.dirty = true;
    if (!subscriber.running) void pump(subscriber);
  };

  return {
    handle: (input: Input, context: Context): void => {
      if (context.signal.aborted) return;
      const subscriber: Subscriber<Input, Event, Context> = { input, context, sent: null, running: false, dirty: false };
      subscribers.add(subscriber);
      context.signal.addEventListener(
        "abort",
        () => {
          subscribers.delete(subscriber);
        },
        { once: true },
      );
      send(subscriber);
    },
    publish: (): void => {
      for (const subscriber of subscribers) send(subscriber);
    },
  };
}
