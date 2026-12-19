import { Result } from "better-result";
import { type ConnectionOptions, type JobsOptions, Queue, UnrecoverableError, Worker } from "bullmq";
import { BullMQOtel } from "bullmq-otel";

import { singleton } from "../../di";
import { createLogger } from "../../logger";
import type { RedisOptions } from "../../redis/client";
import type { EnqueueOptions, JobDispatcher, JobHandler, RegisterJobOptions } from "../queue.port";
import { toBullmqJobId } from "./bullmq-job-id";

const jobRetentionOptions = {
  removeOnComplete: { count: 1_000 },
  removeOnFail: { count: 5_000 },
} satisfies JobsOptions;

@singleton()
export class BullMQJobDispatcher implements JobDispatcher {
  private readonly logger = createLogger(BullMQJobDispatcher.name);
  private readonly queues = new Map<string, Queue>();
  private readonly workers = new Map<string, Worker>();
  /**
   * BullMQ's own OpenTelemetry hooks: a producer span on `add` whose context travels with the job, and a consumer span
   * around the processor, so a job is part of the trace that enqueued it (logs and SQL inside the handler included).
   * No-ops without an OTel SDK. millstream's queues are traced by `@millstream/otel` instead.
   */
  private readonly telemetry = new BullMQOtel({ tracerName: "@app/common/queue", meterName: "@app/common/queue", enableMetrics: true });

  constructor(
    private readonly connection: RedisOptions,
    private readonly workersEnabled = true,
  ) {}

  async enqueue(name: string, payload: unknown, opts?: EnqueueOptions): Promise<void> {
    const jobOptions: JobsOptions | undefined = opts
      ? {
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
        }
      : jobRetentionOptions;
    await this.getQueue(name).add(name, payload, jobOptions);
  }

  registerJob(name: string, handler: JobHandler, opts?: RegisterJobOptions): void {
    if (!this.workersEnabled) return;
    if (this.workers.has(name)) {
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
        connection: this.connection as unknown as ConnectionOptions,
        concurrency: opts?.concurrency ?? 1,
        telemetry: this.telemetry,
      },
    );
    worker.on("failed", (job, err) => {
      this.logger.error({ err, name, jobId: job?.id, attemptsMade: job?.attemptsMade }, "bullmq job failed");
    });
    worker.on("error", (err) => {
      this.logger.error({ err, name }, "bullmq worker error");
    });
    this.workers.set(name, worker);
  }

  async scheduleRepeat(name: string, intervalMs: number): Promise<void> {
    await this.getQueue(name).upsertJobScheduler(
      name,
      { every: intervalMs },
      {
        name,
        data: {},
        opts: jobRetentionOptions,
      },
    );
    this.logger.debug({ name, intervalMs }, "bullmq repeat job scheduled");
  }

  async unscheduleRepeat(name: string): Promise<void> {
    await this.getQueue(name).removeJobScheduler(name);
  }

  private getQueue(name: string): Queue {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue(name, {
        // Producers must fail when Redis is unavailable instead of buffering indefinitely.
        // In particular, the outbox relay holds database row locks until enqueue settles.
        connection: { ...this.connection, enableOfflineQueue: false, maxRetriesPerRequest: 1 } as unknown as ConnectionOptions,
        telemetry: this.telemetry,
      });
      this.queues.set(name, queue);
    }
    return queue;
  }
}
