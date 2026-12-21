import type { TxToken } from "../cqrs/tx";
import type { SqlQueryBuilder } from "../db/kysely";
import type { DomainEventItem, IntegrationEventItem } from "../ddd/events";
import type { JobDispatcher } from "../queue/queue.port";
import { createInProcessDispatcher } from "./in-process";
import { createOutboxRelay, type OutboxRelayConfig, type RelayBatchResult } from "./outbox-relay";
import { appendOutboxEvents } from "./outbox-store";
import { registerIntegrationWorkers } from "./outbox-workers";
import type { DomainEventSubscription, IntegrationEventSubscription } from "./subscription";

export type EventRuntimeOptions = {
  readonly db: SqlQueryBuilder;
  /** Required when `enableWorkers` is true (API process). Omit for CLI / write-only processes. */
  readonly queue?: JobDispatcher;
  readonly domainSubscriptions: readonly DomainEventSubscription[];
  readonly integrationSubscriptions: readonly IntegrationEventSubscription[];
  readonly outbox?: OutboxRelayConfig;
  readonly enableWorkers?: boolean;
  readonly inProcessConcurrency?: number;
};

export interface EventRuntime {
  appendOutbox(tx: TxToken, events: readonly IntegrationEventItem[]): Promise<void>;
  dispatchInProcess(events: readonly DomainEventItem[]): Promise<void>;
  relayOnce(): Promise<RelayBatchResult>;
  start(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Single cohesive event & outbox subsystem:
 * - Domain events -> in-process post-commit best-effort dispatcher (no background loop).
 * - Integration events -> transactional SQL outbox -> Kysely relay -> BullMQ workers (at-least-once).
 */
export function createEventRuntime(options: EventRuntimeOptions): EventRuntime {
  const dispatchInProcess = createInProcessDispatcher(options.domainSubscriptions, {
    concurrency: options.inProcessConcurrency,
  });

  const workersEnabled = options.enableWorkers ?? false;
  if (workersEnabled && !options.queue) {
    throw new Error("createEventRuntime: `queue` is required when `enableWorkers` is true");
  }

  const relay =
    workersEnabled && options.queue
      ? createOutboxRelay({
          db: options.db,
          subscriptions: options.integrationSubscriptions,
          dispatcher: options.queue,
          ...options.outbox,
        })
      : undefined;

  if (workersEnabled && options.queue) {
    registerIntegrationWorkers(options.integrationSubscriptions, options.queue);
  }

  return {
    appendOutbox: appendOutboxEvents,
    dispatchInProcess,
    relayOnce: async () => (relay ? relay.relayOnce() : { claimed: 0, relayed: 0, deferred: 0 }),
    start: async () => {
      await relay?.start();
    },
    close: async () => {
      await relay?.close();
    },
  };
}
