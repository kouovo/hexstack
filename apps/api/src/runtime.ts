import { createInfrastructure, createSharedPolicies } from "@app/common/bootstrap";
import { createTxRunner } from "@app/common/db";
import { createInProcessEventBus, mergeEventSubscriptions, outboxEventNames, registerOutboxWorkers } from "@app/common/events";
import { createMillstreamDomainEventPipeline } from "@app/common/events/millstream";
import {
  createArgon2PasswordHasher,
  createIdentityApp,
  createIdentitySubscriptions,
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
  createTodoSubscriptions,
  TODO_PUBLIC_ERRORS,
  todoPermissionDeclaration,
} from "@app/todo";

import { createApp } from "./app";
import { startMaintenanceScheduler } from "./maintenance";

/** Explicit composition root for the API process: no DI container, compiler-checked wiring order, deterministic close. */
export function createApiRuntime() {
  const infra = createInfrastructure({ enableWorkers: true });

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

  // Event subscriptions -> in-process bus + outbox event names -> transactional runner
  const subscriptions = mergeEventSubscriptions([createIdentitySubscriptions(), createTodoSubscriptions({ todoStore })]);
  const inProcess = createInProcessEventBus(subscriptions.inProcess);
  const runInTx = createTxRunner({
    db: infra.db,
    durableEventNames: outboxEventNames(subscriptions),
    publishInProcess: (events) => inProcess.bus.publishMany([...events]),
  });

  // Application layers
  const todo = createTodoApp({ todoStore, todoReader, runInTx, authPolicy });
  const identity = createIdentityApp({ userStore, userReader, sessionStore, hasher, rateLimiter, runInTx, authPolicy });

  // Workers and outbox relay
  registerOutboxWorkers(subscriptions.outbox, infra.queue);
  const domainEvents = createMillstreamDomainEventPipeline({
    db: infra.db,
    routes: subscriptions.outbox,
    dispatcher: infra.queue,
  });

  // HTTP surface
  const app = createApp({ todo, identity, publicErrors });

  return {
    app,
    async startBackground(): Promise<void> {
      await startMaintenanceScheduler(infra.queue, identity.sessions);
      await domainEvents.start();
    },
    async close(): Promise<void> {
      await domainEvents.close();
      await inProcess.close();
      await infra.close();
    },
  };
}
