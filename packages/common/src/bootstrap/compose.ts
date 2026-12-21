import { PostgresJSDialect } from "kysely-postgres-js";

import { composeAuthorizationPolicy, type AuthorizationPolicy, type PermissionDeclaration } from "../auth";
import { createKyselyQueryBuilder, createPostgresClient, resolvePostgresUrl, type SqlQueryBuilder } from "../db";
import type { DatabaseConfig, RedisConfig } from "../env";
import { COMMON_PUBLIC_ERRORS, createPublicErrorCatalog, type PublicErrorCatalog, type PublicErrorMap } from "../errors";
import { createBullMQJobDispatcher } from "../queue/bullmq";
import type { JobDispatcher } from "../queue/queue.port";
import { createRedisClient, parseRedisUrl, resolveRedisUrl, type Redis } from "../redis";

export type SharedPolicies = {
  readonly authPolicy: AuthorizationPolicy;
  readonly publicErrors: PublicErrorCatalog;
};

/** Pure composition of cross-context authorization policy and public error projections. */
export function createSharedPolicies(input: {
  readonly permissions: readonly PermissionDeclaration[];
  readonly publicErrors: readonly PublicErrorMap<any>[];
}): SharedPolicies {
  return {
    authPolicy: composeAuthorizationPolicy(input.permissions),
    publicErrors: createPublicErrorCatalog([COMMON_PUBLIC_ERRORS, ...input.publicErrors]),
  };
}

export type InfrastructureOptions = {
  readonly db: Pick<DatabaseConfig, "url" | "prepare">;
  readonly redis: Pick<RedisConfig, "url">;
  /** Start BullMQ workers in this process. The CLI turns them off. */
  readonly enableWorkers?: boolean;
};

export interface Infrastructure {
  readonly db: SqlQueryBuilder;
  readonly redis: Redis;
  readonly queue: JobDispatcher;
  close(): Promise<void>;
}

export interface DatabaseOnly {
  readonly db: SqlQueryBuilder;
  close(): Promise<void>;
}

/** Minimal Postgres-only infrastructure for processes without Redis/BullMQ workers (e.g. CLI). */
export function createPostgresDatabase(dbConfig: Pick<DatabaseConfig, "url" | "prepare">): DatabaseOnly {
  const sql = createPostgresClient(resolvePostgresUrl(dbConfig), { prepare: dbConfig.prepare });
  const db = createKyselyQueryBuilder(new PostgresJSDialect({ postgres: sql }));
  return {
    db,
    async close() {
      await db.destroy();
    },
  };
}

/** Explicit shared infrastructure resources with deterministic teardown via `close()`. */
export function createInfrastructure({ db: dbConfig, redis: redisConfig, enableWorkers = true }: InfrastructureOptions): Infrastructure {
  const postgres = createPostgresDatabase(dbConfig);
  const redisOptions = parseRedisUrl(resolveRedisUrl(redisConfig));
  const redis = createRedisClient(redisOptions);
  const queue = createBullMQJobDispatcher(redisOptions, { workersEnabled: enableWorkers });

  return {
    db: postgres.db,
    redis,
    queue,
    async close() {
      await queue.close();
      await redis.quit().catch(() => undefined);
      await postgres.close();
    },
  };
}
