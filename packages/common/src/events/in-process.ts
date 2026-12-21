import type { DomainEventItem } from "../ddd/events";
import { createLogger } from "../logger";
import { indexSubscriptions, type DomainEventSubscription } from "./subscription";

const DEFAULT_MAX_CONCURRENCY = 32;

export type DispatchInProcess = (events: readonly DomainEventItem[]) => Promise<void>;

export type InProcessDispatcherOptions = {
  /** Upper bound on concurrent handler invocations per dispatch batch. */
  readonly concurrency?: number;
};

async function runBounded(tasks: readonly (() => Promise<void>)[], concurrency: number): Promise<void> {
  if (tasks.length === 0) return;
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, tasks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < tasks.length) {
        const task = tasks[nextIndex++];
        if (task) await task();
      }
    }),
  );
}

/**
 * Pure post-commit in-process domain event dispatcher: no background loop, no JSON round-trip, no `close()`.
 * Handlers run concurrently up to `concurrency`; individual failures are logged and isolated.
 */
export function createInProcessDispatcher(
  subscriptions: readonly DomainEventSubscription[],
  options: InProcessDispatcherOptions = {},
): DispatchInProcess {
  const logger = createLogger("in-process-events");
  const byEvent = indexSubscriptions(subscriptions, "Domain event");
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_MAX_CONCURRENCY);

  return async (events) => {
    const tasks: Array<() => Promise<void>> = [];
    for (const item of events) {
      const subs = byEvent.get(item.name);
      if (!subs) continue;
      for (const sub of subs) {
        tasks.push(async () => {
          try {
            await sub.handler(item.payload, { id: item.id });
          } catch (err) {
            logger.error({ err, handler: sub.name, eventId: item.id }, "in-process event handler failed");
          }
        });
      }
    }
    await runBounded(tasks, concurrency);
  };
}
