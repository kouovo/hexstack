import { z } from "../zod";
import { serverEnvSchema } from "./schema";

const serverEnvObject = z.object(serverEnvSchema);

export type HttpConfig = {
  readonly port: number;
  readonly corsOrigins: readonly string[];
};

export type AuthConfig = {
  readonly sessionCookieSecure: boolean;
};

export type DatabaseConfig = {
  readonly url: string | undefined;
  readonly directUrl: string | undefined;
  readonly prepare: boolean;
  readonly statementTimeoutMs: number;
  readonly heavyStatementTimeoutMs: number;
};

export type RedisConfig = {
  readonly url: string | undefined;
};

export type OutboxConfig = {
  readonly pollIntervalMs: number;
  readonly jobAttempts: number;
  readonly jobBackoffMs: number;
  readonly backlogWarnCount: number;
  readonly backlogWarnAgeSeconds: number;
};

export type AppConfig = {
  readonly nodeEnv: "development" | "test" | "production";
  readonly http: HttpConfig;
  readonly auth: AuthConfig;
  readonly db: DatabaseConfig;
  readonly redis: RedisConfig;
  readonly outbox: OutboxConfig;
};

/**
 * Pure parser turning raw environment variables into grouped, immutable config slices.
 * Call once at process entry (`apps/api`, `apps/cli`) and pass each slice explicitly to factories.
 */
export function parseAppConfig(rawEnv: Record<string, string | undefined> = process.env): AppConfig {
  const normalized: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(rawEnv)) {
    normalized[key] = value === "" ? undefined : value;
  }

  const parsed = serverEnvObject.parse(normalized);

  return Object.freeze({
    nodeEnv: parsed.NODE_ENV,
    http: Object.freeze({
      port: parsed.PORT,
      corsOrigins: Object.freeze([...parsed.CORS_ORIGINS]),
    }),
    auth: Object.freeze({
      sessionCookieSecure: parsed.SESSION_COOKIE_SECURE,
    }),
    db: Object.freeze({
      url: parsed.POSTGRES_URL,
      directUrl: parsed.POSTGRES_DIRECT_URL,
      prepare: parsed.POSTGRES_PREPARE,
      statementTimeoutMs: parsed.DB_STATEMENT_TIMEOUT_MS,
      heavyStatementTimeoutMs: parsed.DB_HEAVY_STATEMENT_TIMEOUT_MS,
    }),
    redis: Object.freeze({
      url: parsed.REDIS_URL,
    }),
    outbox: Object.freeze({
      pollIntervalMs: parsed.OUTBOX_POLL_INTERVAL_MS,
      jobAttempts: parsed.DOMAIN_EVENT_JOB_ATTEMPTS,
      jobBackoffMs: parsed.DOMAIN_EVENT_JOB_BACKOFF_MS,
      backlogWarnCount: parsed.OUTBOX_BACKLOG_WARN_COUNT,
      backlogWarnAgeSeconds: parsed.OUTBOX_BACKLOG_WARN_AGE_SECONDS,
    }),
  });
}
