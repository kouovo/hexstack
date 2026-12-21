import { Result } from "better-result";
import { type ConnectionOptions, type JobsOptions, Queue, UnrecoverableError, Worker } from "bullmq";

import { createLogger } from "../../logger";
import type { RedisOptions } from "../../redis/client";
import type { EnqueueOptions, JobDispatcher, JobHandler, RegisterJobOptions } from "../queue.port";
import { toBullmqJobId } from "./bullmq-job-id";

const jobRetentionOptions = {
  removeOnComplete: { count: 1_000 },
  removeOnFail: { count: 5_000 },
} satisfies JobsOptions;

export type BullMQDispatcherOptions = {
  readonly workersEnabled?: boolean;
};

/** Pure mapping from port options to BullMQ JobsOptions. */
function buildJobOptions(opts?: EnqueueOptions): JobsOptions {
  if (!opts) return jobRetentionOptions;
  return {
    jobId: toBullmqJobId(opts.jobId),
    delay: opts.delayMs,
    deduplication: opts.debounce
      ? {
          id: opts.debounce.id,
          ttl: opts.debounce.ttlMs,
          extend: true,
          replace: true,
        }
      : undefined,
    attempts: opts.attempts,
    backoff: opts.backoffDelayMs
      ? {
          type: "exponential",
          delay: opts.backoffDelayMs,
        }
      : undefined,
    ...jobRetentionOptions,
  };
}

/** Closure-based BullMQ dispatcher with explicit worker/queue teardown via `close()`. */
export function createBullMQJobDispatcher(
  connection: RedisOptions,
  { workersEnabled = true }: BullMQDispatcherOptions = {},
): JobDispatcher {
  const logger = createLogger("BullMQJobDispatcher");
  const queues = new Map<string, Queue>();
  const workers = new Map<string, Worker>();

  const getQueue = (name: string): Queue => {
    let queue = queues.get(name);
    if (!queue) {
      queue = new Queue(name, {
        // Producers must fail when Redis is unavailable instead of buffering indefinitely.
        // In particular, the outbox relay holds database row locks until enqueue settles.
        connection: { ...connection, enableOfflineQueue: false, maxRetriesPerRequest: 1 } as unknown as ConnectionOptions,
      });
      queues.set(name, queue);
    }
    return queue;
  };

  return {
    async enqueue(name: string, payload: unknown, opts?: EnqueueOptions): Promise<void> {
      await getQueue(name).add(name, payload, buildJobOptions(opts));
    },

    registerJob(name: string, handler: JobHandler, opts?: RegisterJobOptions): void {
      if (!workersEnabled) return;
      if (workers.has(name)) {
        throw new Error(`worker already registered for "${name}"`);
      }
      const worker = new Worker(
        name,
        async (job) => {
          const outcome = await handler(job.data);
          if (Result.isError(outcome)) {
            const error = outcome.error;
            if (!error.retryable) {
              const failure = new UnrecoverableError(error.message);
              failure.cause = error;
              throw failure;
            }
            throw error;
          }
        },
        {
          connection: connection as unknown as ConnectionOptions,
          concurrency: opts?.concurrency ?? 1,
        },
      );
      worker.on("failed", (job, err) => {
        logger.error({ err, name, jobId: job?.id, attemptsMade: job?.attemptsMade }, "bullmq job failed");
      });
      worker.on("error", (err) => {
        logger.error({ err, name }, "bullmq worker error");
      });
      workers.set(name, worker);
    },

    async scheduleRepeat(name: string, intervalMs: number): Promise<void> {
      await getQueue(name).upsertJobScheduler(
        name,
        { every: intervalMs },
        {
          name,
          data: {},
          opts: jobRetentionOptions,
        },
      );
      logger.debug({ name, intervalMs }, "bullmq repeat job scheduled");
    },

    async unscheduleRepeat(name: string): Promise<void> {
      await getQueue(name).removeJobScheduler(name);
    },

    async close(): Promise<void> {
      await Promise.all([...workers.values()].map((worker) => worker.close()));
      await Promise.all([...queues.values()].map((queue) => queue.close()));
      workers.clear();
      queues.clear();
    },
  };
}
