import { PostgresJSDialect } from "kysely-postgres-js";

import { composeAuthorizationPolicy, type AuthorizationPolicy, type PermissionDeclaration } from "../auth";
import { createKyselyQueryBuilder, createPostgresClient, type SqlQueryBuilder } from "../db";
import { COMMON_PUBLIC_ERRORS, createPublicErrorCatalog, type PublicErrorCatalog, type PublicErrorMap } from "../errors";
import { createBullMQJobDispatcher } from "../queue/bullmq";
import type { JobDispatcher } from "../queue/queue.port";
import { createRedisClient, getRedisOptions, type Redis } from "../redis";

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
  readonly databaseUrl?: string;
  readonly prepare?: boolean;
  /** Start BullMQ workers in this process. The CLI turns them off. */
  readonly enableWorkers?: boolean;
};

export interface Infrastructure {
  readonly db: SqlQueryBuilder;
  readonly redis: Redis;
  readonly queue: JobDispatcher;
  close(): Promise<void>;
}

/** Explicit shared infrastructure resources with deterministic teardown via `close()`. */
export function createInfrastructure({ databaseUrl, prepare, enableWorkers = true }: InfrastructureOptions = {}): Infrastructure {
  const sql = createPostgresClient(databaseUrl, { prepare });
  const db = createKyselyQueryBuilder(new PostgresJSDialect({ postgres: sql }));
  const redis = createRedisClient();
  const queue = createBullMQJobDispatcher(getRedisOptions(), { workersEnabled: enableWorkers });

  return {
    db,
    redis,
    queue,
    async close() {
      await queue.close();
      await redis.quit().catch(() => undefined);
      await db.destroy();
    },
  };
}
