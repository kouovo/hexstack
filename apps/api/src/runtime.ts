import { createInfrastructure, createReadinessChecker, createSharedPolicies } from "@app/common/bootstrap";
import { createDbTxRunner } from "@app/common/db";
import type { AppConfig } from "@app/common/env";
import { createEventRuntime, withDomainEvents } from "@app/common/events";
import {
  createArgon2PasswordHasher,
  createIdentityApp,
  createIdentityDomainSubscriptions,
  createIdentityIntegrationSubscriptions,
  createKyselySessionStore,
  createKyselyUserReader,
  createKyselyUserStore,
  createRedisRateLimiter,
  IDENTITY_PUBLIC_ERRORS,
  identityPermissionDeclaration,
} from "@app/identity";
import {
  createKyselyTodoReader,
  createKyselyTodoStore,
  createTodoApp,
  createTodoDomainSubscriptions,
  createTodoIntegrationSubscriptions,
  TODO_PUBLIC_ERRORS,
  todoPermissionDeclaration,
} from "@app/todo";

import { createApp } from "./app";
import { startMaintenanceScheduler } from "./maintenance";

/** Explicit composition root for the API process: receives parsed config slices and returns a deterministic close(). */
export function createApiRuntime(config: AppConfig) {
  const infra = createInfrastructure({
    db: config.db,
    redis: config.redis,
    enableWorkers: true,
  });

  const { authPolicy, publicErrors } = createSharedPolicies({
    permissions: [identityPermissionDeclaration, todoPermissionDeclaration],
    publicErrors: [IDENTITY_PUBLIC_ERRORS, TODO_PUBLIC_ERRORS],
  });

  // Outbound adapters
  const todoStore = createKyselyTodoStore(infra.db);
  const todoReader = createKyselyTodoReader(infra.db);
  const userStore = createKyselyUserStore(infra.db);
  const userReader = createKyselyUserReader(infra.db);
  const sessionStore = createKyselySessionStore(infra.db);
  const hasher = createArgon2PasswordHasher();
  const rateLimiter = createRedisRateLimiter(infra.redis);

  // Domain events (in-process) + Integration events (SQL outbox -> relay -> BullMQ)
  const events = createEventRuntime({
    db: infra.db,
    queue: infra.queue,
    domainSubscriptions: [...createIdentityDomainSubscriptions(), ...createTodoDomainSubscriptions()],
    integrationSubscriptions: [...createIdentityIntegrationSubscriptions(), ...createTodoIntegrationSubscriptions({ todoStore })],
    outbox: {
      pollIntervalMs: config.outbox.pollIntervalMs,
      jobAttempts: config.outbox.jobAttempts,
      jobBackoffMs: config.outbox.jobBackoffMs,
    },
    enableWorkers: true,
  });
  const runInTx = withDomainEvents(createDbTxRunner(infra.db), events);

  // Application layers
  const todo = createTodoApp({ todoStore, todoReader, runInTx, authPolicy });
  const identity = createIdentityApp({ userStore, userReader, sessionStore, hasher, rateLimiter, runInTx, authPolicy });

  // HTTP surface
  const app = createApp({
    todo,
    identity,
    publicErrors,
    trustedOrigins: config.http.corsOrigins,
    sessionCookieSecure: config.auth.sessionCookieSecure,
    checkReadiness: createReadinessChecker({ db: infra.db, redis: infra.redis }),
  });

  return {
    app,
    async startBackground(): Promise<void> {
      await startMaintenanceScheduler({
        dispatcher: infra.queue,
        sessions: identity.sessions,
        db: infra.db,
        outboxThresholds: {
          warnCount: config.outbox.backlogWarnCount,
          warnAgeSeconds: config.outbox.backlogWarnAgeSeconds,
        },
      });
      await events.start();
    },
    async close(): Promise<void> {
      await events.close();
      await infra.close();
    },
  };
}
