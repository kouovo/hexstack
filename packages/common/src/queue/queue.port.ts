import type { Result } from "better-result";

import type { DomainError } from "../ddd/domain-error";
import { inject } from "../di";

export type JobHandler = (payload: unknown) => Promise<Result<void, DomainError>>;

export interface RegisterJobOptions {
  concurrency?: number;
}

export interface EnqueueOptions {
  jobId?: string;
  /** Delay before the job becomes available, in milliseconds. */
  delayMs?: number;
  /** Debounce window: jobs with the same `id` are collapsed and the window extends on each enqueue. */
  debounce?: {
    id: string;
    ttlMs: number;
  };
  attempts?: number;
  /** Exponential backoff base delay, in milliseconds. */
  backoffDelayMs?: number;
}

export interface JobDispatcher {
  enqueue(name: string, payload: unknown, opts?: EnqueueOptions): Promise<void>;
  registerJob(name: string, handler: JobHandler, opts?: RegisterJobOptions): void;
  scheduleRepeat(name: string, intervalMs: number): Promise<void>;
  /** Removes a schedule created by scheduleRepeat (e.g. a retired tick). No-op when absent. */
  unscheduleRepeat(name: string): Promise<void>;
}

export const JOB_DISPATCHER = Symbol.for("JOB_DISPATCHER");
export const injectJobDispatcher = () => inject(JOB_DISPATCHER);
