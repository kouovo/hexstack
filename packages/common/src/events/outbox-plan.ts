import type { EnqueueOptions } from "../queue/queue.port";
import type { OutboxRow } from "./outbox-store";
import type { OutboxJobData } from "./outbox-workers";
import type { IntegrationEventSubscription } from "./subscription";

export type PlannedOutboxJob = {
  readonly queue: string;
  readonly data: OutboxJobData;
  readonly options: Pick<EnqueueOptions, "jobId" | "attempts" | "backoffDelayMs">;
};

export type OutboxBatchPlan = {
  readonly jobs: readonly PlannedOutboxJob[];
  readonly deleteIds: readonly string[];
  /** Events with no subscription in this process (e.g. rolling deploy): left untouched in the outbox. */
  readonly deferredEventNames: readonly string[];
};

export type OutboxRetryPolicy = {
  readonly attempts: number;
  readonly backoffDelayMs: number;
};

/** Groups outbox subscription queue names by integration event wire name. */
export function groupIntegrationQueuesByEvent(
  subscriptions: readonly IntegrationEventSubscription[],
): ReadonlyMap<string, readonly string[]> {
  const byEvent = new Map<string, string[]>();
  for (const { event, name } of subscriptions) {
    byEvent.set(event.name, [...(byEvent.get(event.name) ?? []), name]);
  }
  return byEvent;
}

/**
 * Pure relay decision: maps a batch of claimed outbox rows to deterministic BullMQ job descriptors,
 * row IDs to delete, and unknown event names to defer without throwing.
 */
export function planOutboxBatch(
  rows: readonly OutboxRow[],
  queuesByEvent: ReadonlyMap<string, readonly string[]>,
  retryPolicy: OutboxRetryPolicy,
): OutboxBatchPlan {
  const jobs: PlannedOutboxJob[] = [];
  const deleteIds: string[] = [];
  const deferredSet = new Set<string>();

  for (const row of rows) {
    const queues = queuesByEvent.get(row.event_name);
    if (!queues || queues.length === 0) {
      deferredSet.add(row.event_name);
      continue;
    }

    const data: OutboxJobData = {
      eventId: row.event_id,
      ...(row.correlation_id === null ? {} : { correlationId: row.correlation_id }),
      payload: row.payload,
    };

    for (const queue of queues) {
      jobs.push({
        queue,
        data,
        options: {
          jobId: `${queue}__${row.event_id}`,
          attempts: retryPolicy.attempts,
          backoffDelayMs: retryPolicy.backoffDelayMs,
        },
      });
    }
    deleteIds.push(row.id);
  }

  return { jobs, deleteIds, deferredEventNames: [...deferredSet] };
}
