import type { Result } from "better-result";

import type { DomainError } from "../ddd/domain-error";

export type JobHandler = (payload: unknown) => Promise<Result<void, DomainError>>;

export interface RegisterJobOptions {
  readonly concurrency?: number;
}

export interface EnqueueOptions {
  readonly jobId?: string;
  /** Delay before the job becomes available, in milliseconds. */
  readonly delayMs?: number;
  /** Debounce window: jobs with the same `id` are collapsed and the window extends on each enqueue. */
  readonly debounce?: {
    readonly id: string;
    readonly ttlMs: number;
  };
  readonly attempts?: number;
  /** Exponential backoff base delay, in milliseconds. */
  readonly backoffDelayMs?: number;
}

export interface JobDispatcher {
  enqueue(name: string, payload: unknown, opts?: EnqueueOptions): Promise<void>;
  registerJob(name: string, handler: JobHandler, opts?: RegisterJobOptions): void;
  scheduleRepeat(name: string, intervalMs: number): Promise<void>;
  /** Removes a schedule created by scheduleRepeat (e.g. a retired tick). No-op when absent. */
  unscheduleRepeat(name: string): Promise<void>;
  close(): Promise<void>;
}
