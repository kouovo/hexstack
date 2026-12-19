import type { Result } from "better-result";

import { inject } from "../di";
import type { NotFoundError } from "../errors/common.errors";

/** Seconds a negative entry (loader `Ok(undefined)` / `Err(NotFoundError)`) is cached. `emptyTtlSeconds: 0` disables. */
export const CACHE_EMPTY_TTL_SECONDS = 30;

export interface CacheGetOptions {
  /** Log label for this read path. */
  statsType?: string;
  /** Single-flight misses across replicas. */
  lock?: boolean;
  /** Distinguishes filters/limits/cursors under one versioned namespace. Keep it short: hash large inputs. */
  queryKey?: string;
  /** Overrides `CACHE_EMPTY_TTL_SECONDS` for negative entries; `0` disables negative caching. */
  emptyTtlSeconds?: number;
}

/**
 * JSON read cache: cache DTOs, never entities, sessions, password hashes or authorization decisions.
 * Loaders return a Result: `Ok(undefined)` and `Err(NotFoundError)` are cached as short negative entries; other Err
 * values and unexpected throws are not cached. `bumpVersion` (after commit) invalidates a whole versioned namespace
 * without key scans. Store failures fail open.
 */
export interface CachePort {
  get<T>(key: string, options?: CacheGetOptions): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  delete(key: string): Promise<void>;
  getOrSet<T, E>(
    key: string,
    loader: () => Promise<Result<T, E>>,
    ttlSeconds?: number,
    options?: CacheGetOptions,
  ): Promise<Result<T, E | NotFoundError>>;

  getOrSetVersioned<T, E>(
    namespace: string,
    loader: () => Promise<Result<T, E>>,
    ttlSeconds?: number,
    options?: CacheGetOptions,
  ): Promise<Result<T, E | NotFoundError>>;
  bumpVersion(namespace: string): Promise<void>;
}

export const CACHE = Symbol.for("CACHE");
export const injectCache = () => inject(CACHE);
