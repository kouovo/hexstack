import { z } from "../zod";

/** Strict "true"/"false" environment flag; undefined falls back to `fallback`, anything else fails validation. */
const booleanEnv = (fallback: boolean) =>
  z
    .enum(["true", "false"])
    .default(fallback ? "true" : "false")
    .transform((value) => value === "true");

export const serverEnvSchema = {
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3001),
  /** Adds `Secure` to the session cookie. Keep true; Safari needs false for plain-http localhost. */
  SESSION_COOKIE_SECURE: booleanEnv(true),
  /** Comma-separated list of browser origins allowed by CORS. */
  CORS_ORIGINS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  /** App connection string. May point at a transaction-mode pooler such as PgBouncer. */
  POSTGRES_URL: z.string().optional(),
  /** Direct (non-pooled) Postgres for migrations, which need session state. Defaults to POSTGRES_URL. */
  POSTGRES_DIRECT_URL: z.string().optional(),
  /** Use named prepared statements. Set false behind poolers without prepared-statement support. */
  POSTGRES_PREPARE: booleanEnv(true),
  REDIS_URL: z.string().trim().optional(),
  /** Postgres statement_timeout for ordinary app transactions. 0 = disabled. */
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().nonnegative().default(0),
  /** Postgres statement_timeout for heavy operations. 0 = disabled. */
  DB_HEAVY_STATEMENT_TIMEOUT_MS: z.coerce.number().int().nonnegative().default(120_000),
  /** How often (ms) the relay polls outbox_events when it is empty. */
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(1_000),
  /** BullMQ execution policy (attempts, exponential backoff) for each job the relay enqueues. */
  DOMAIN_EVENT_JOB_ATTEMPTS: z.coerce.number().int().positive().default(10),
  DOMAIN_EVENT_JOB_BACKOFF_MS: z.coerce.number().int().positive().default(1_000),
  /** Warn in maintenance logs when outbox_events pending rows reach this count. */
  OUTBOX_BACKLOG_WARN_COUNT: z.coerce.number().int().positive().default(1_000),
  /** Warn in maintenance logs when the oldest unrelayed outbox row exceeds this age in seconds. */
  OUTBOX_BACKLOG_WARN_AGE_SECONDS: z.coerce.number().int().positive().default(300),
};

export const clientEnvSchema = {
  NEXT_PUBLIC_RPC_URL: z
    .url({ protocol: /^https?$/ })
    .pipe(
      z.string().refine((value) => {
        const url = new URL(value);
        return !url.username && !url.password;
      }, "Public URLs must not contain credentials"),
    )
    .default("http://localhost:3001/rpc"),
};

export const envSchema = {
  server: serverEnvSchema,
  client: clientEnvSchema,
} as const;
