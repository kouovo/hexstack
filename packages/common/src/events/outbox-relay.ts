import type { SqlQueryBuilder } from "../db/kysely";
import { createLogger } from "../logger";
import type { JobDispatcher } from "../queue/queue.port";
import { groupIntegrationQueuesByEvent, planOutboxBatch } from "./outbox-plan";
import { claimOutboxBatch, deleteOutboxRows, outboxDbOf } from "./outbox-store";
import type { IntegrationEventSubscription } from "./subscription";

const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_POLL_INTERVAL_MS = 1_000;
const DEFAULT_ERROR_BACKOFF_MS = 1_000;
const DEFAULT_JOB_ATTEMPTS = 10;
const DEFAULT_JOB_BACKOFF_MS = 1_000;

export type OutboxRelayConfig = {
  readonly pollIntervalMs?: number;
  readonly batchSize?: number;
  readonly errorBackoffMs?: number;
  readonly jobAttempts?: number;
  readonly jobBackoffMs?: number;
};

export type OutboxRelayOptions = OutboxRelayConfig & {
  readonly db: SqlQueryBuilder;
  readonly subscriptions: readonly IntegrationEventSubscription[];
  readonly dispatcher: JobDispatcher;
};

export type RelayBatchResult = {
  readonly claimed: number;
  readonly relayed: number;
  readonly deferred: number;
};

export interface OutboxRelay {
  /** Processes one batch synchronously (useful in deterministic tests without polling timers). */
  relayOnce(): Promise<RelayBatchResult>;
  /** Starts the background polling loop. */
  start(): Promise<void>;
  /** Signals stop, wakes any sleep immediately, and waits for the active batch to finish. */
  close(): Promise<void>;
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Direct Kysely outbox relay: claims batches with `FOR UPDATE SKIP LOCKED`, plans BullMQ jobs via
 * `planOutboxBatch`, enqueues them, and deletes relayed rows in the same transaction. Unknown events are
 * deferred cleanly without throwing.
 */
export function createOutboxRelay(options: OutboxRelayOptions): OutboxRelay {
  const logger = createLogger("outbox-relay");
  const db = outboxDbOf(options.db);
  const queuesByEvent = groupIntegrationQueuesByEvent(options.subscriptions);
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const batchSize = Math.max(1, options.batchSize ?? DEFAULT_BATCH_SIZE);
  const errorBackoffMs = options.errorBackoffMs ?? DEFAULT_ERROR_BACKOFF_MS;
  const retryPolicy = {
    attempts: options.jobAttempts ?? DEFAULT_JOB_ATTEMPTS,
    backoffDelayMs: options.jobBackoffMs ?? DEFAULT_JOB_BACKOFF_MS,
  };

  let controller: AbortController | undefined;
  let loopPromise: Promise<void> | undefined;

  const relayOnce = async (): Promise<RelayBatchResult> =>
    db.transaction().execute(async (tx) => {
      const rows = await claimOutboxBatch(tx, batchSize);
      if (rows.length === 0) return { claimed: 0, relayed: 0, deferred: 0 };

      const plan = planOutboxBatch(rows, queuesByEvent, retryPolicy);
      if (plan.deferredEventNames.length > 0) {
        logger.warn({ events: plan.deferredEventNames }, "outbox contains unknown integration events; deferring for newer replicas");
      }

      if (plan.jobs.length > 0) {
        await Promise.all(plan.jobs.map((job) => options.dispatcher.enqueue(job.queue, job.data, job.options)));
      }
      if (plan.deleteIds.length > 0) {
        await deleteOutboxRows(tx, plan.deleteIds);
      }

      return {
        claimed: rows.length,
        relayed: plan.deleteIds.length,
        deferred: rows.length - plan.deleteIds.length,
      };
    });

  return {
    relayOnce,

    async start(): Promise<void> {
      if (loopPromise) return;
      const ac = new AbortController();
      controller = ac;
      loopPromise = (async () => {
        while (!ac.signal.aborted) {
          try {
            const step = await relayOnce();
            // Drain immediately when a full batch was relayed; otherwise wait before polling again.
            if (step.relayed < batchSize) {
              await sleepAbortable(pollIntervalMs, ac.signal);
            }
          } catch (err) {
            if (ac.signal.aborted) break;
            logger.error({ err }, "outbox relay batch failed; retrying after backoff");
            await sleepAbortable(errorBackoffMs, ac.signal);
          }
        }
      })();
      logger.info({ subscriptions: options.subscriptions.length, pollIntervalMs }, "outbox relay started");
    },

    async close(): Promise<void> {
      if (!controller || !loopPromise) return;
      controller.abort();
      await loopPromise;
      controller = undefined;
      loopPromise = undefined;
    },
  };
}
