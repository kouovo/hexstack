import { sql, type Kysely } from "kysely";

import { getOutboxBacklog, type OutboxBacklogStats } from "../events";
import { createLogger } from "../logger";

const DEFAULT_TIMEOUT_MS = 2_000;
const logger = createLogger("readiness");

export type CheckStatus = "ok" | "error";

export type ReadinessReport = {
  readonly status: "ok" | "degraded";
  readonly checks: {
    readonly postgres: CheckStatus;
    readonly redis: CheckStatus;
  };
  readonly outbox?: OutboxBacklogStats;
};

export type ReadinessChecker = () => Promise<ReadinessReport>;

export type ReadinessCheckerOptions = {
  readonly db: Kysely<any>;
  readonly redis: { ping(): Promise<string> };
  readonly timeoutMs?: number;
};

async function withTimeout<T>(work: () => Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`readiness check timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Checks core process dependencies (Postgres + Redis) within a bounded timeout and attaches
 * non-failing outbox backlog stats for observability. Outbox lag never marks the HTTP pod unready.
 */
export function createReadinessChecker({ db, redis, timeoutMs = DEFAULT_TIMEOUT_MS }: ReadinessCheckerOptions): ReadinessChecker {
  return async (): Promise<ReadinessReport> => {
    const [pgResult, redisResult] = await Promise.allSettled([
      withTimeout(() => sql`SELECT 1`.execute(db), timeoutMs),
      withTimeout(() => redis.ping(), timeoutMs),
    ]);

    const postgres: CheckStatus = pgResult.status === "fulfilled" ? "ok" : "error";
    const redisStatus: CheckStatus = redisResult.status === "fulfilled" ? "ok" : "error";

    if (pgResult.status === "rejected") {
      logger.warn({ err: pgResult.reason }, "readiness check failed: postgres");
    }
    if (redisResult.status === "rejected") {
      logger.warn({ err: redisResult.reason }, "readiness check failed: redis");
    }

    let outbox: OutboxBacklogStats | undefined;
    if (postgres === "ok") {
      try {
        outbox = await withTimeout(() => getOutboxBacklog(db), timeoutMs);
      } catch (err) {
        logger.warn({ err }, "outbox backlog telemetry query failed");
      }
    }

    const status = postgres === "ok" && redisStatus === "ok" ? "ok" : "degraded";
    return {
      status,
      checks: { postgres, redis: redisStatus },
      ...(outbox === undefined ? {} : { outbox }),
    };
  };
}
