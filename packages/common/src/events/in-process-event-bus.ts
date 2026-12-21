import { AsyncLocalStorage } from "node:async_hooks";

import { CORRELATION_ID, dropOnError, MemoryPubSub, Router, type Message } from "@millstream/core";
import { EventBus, EventProcessor } from "@millstream/cqrs";

import { createLogger, toFieldsLogger } from "../logger";
import type { EventSubscription } from "./subscription";

// One shared topic: `EventBus.publishMany` publishes topic groups one after another, a single topic means one parallel batch.
const IN_PROCESS_TOPIC = "in-process-domain-events";
const topic = () => IN_PROCESS_TOPIC;

// Bound on in-flight handler calls per process: a burst of events must not spawn unbounded parallel work.
const MAX_CONCURRENT_HANDLER_CALLS = 32;

// Handlers see the async context `router.run()` started in; run it in the module-load snapshot.
const rootContext = AsyncLocalStorage.snapshot();

export interface InProcessEventBus {
  readonly bus: EventBus;
  close(): Promise<void>;
}

/**
 * Best effort and unordered: handlers run in parallel (at most 32 at once).
 * `publishMany` resolves once every handler finishes.
 */
export function createInProcessEventBus(subscriptions: readonly EventSubscription[]): InProcessEventBus {
  const logger = createLogger("in-process-events");
  const pubsub = new MemoryPubSub({ blockPublishUntilSubscriberAck: true, concurrency: MAX_CONCURRENT_HANDLER_CALLS });
  const router = new Router({ logger: toFieldsLogger(logger) });
  const processor = new EventProcessor({
    router,
    subscriber: pubsub,
    topic,
    middlewares: [
      dropOnError({
        onDrop: ({ error, handlerName }) => logger.error({ err: error, handler: handlerName }, "event handler failed"),
      }),
    ],
  });
  for (const subscription of subscriptions) {
    processor.on(
      subscription.event,
      subscription.name,
      (payload: unknown, msg: Message) => subscription.handler(payload, { id: msg.uuid, correlationId: msg.metadata[CORRELATION_ID] }),
      { concurrency: MAX_CONCURRENT_HANDLER_CALLS },
    );
  }
  // Without router plugins, run() subscribes every handler synchronously: nothing published after this is missed.
  void rootContext(() => router.run()).catch((error: unknown) => logger.error({ err: error }, "in-process event router stopped"));

  return {
    bus: new EventBus({ publisher: pubsub, topic }),
    async close() {
      await router.close();
      await pubsub.close();
    },
  };
}
