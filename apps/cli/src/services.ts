import type { IdentityApp } from "@app/identity";

import type { CliServices } from "./context";

type LoadedRuntime = {
  readonly identity: IdentityApp;
  close(): Promise<void>;
};

/** Lazy composition root for the CLI: infrastructure loads on first command use, never for `--help`. */
export function createCliServices(): CliServices {
  let runtime: Promise<LoadedRuntime> | undefined;

  const load = (): Promise<LoadedRuntime> => {
    runtime ??= (async () => {
      const [
        { createInfrastructure, createSharedPolicies },
        { createTxRunner },
        { createInProcessEventBus, mergeEventSubscriptions, outboxEventNames },
        identityPkg,
        todoPkg,
      ] = await Promise.all([
        import("@app/common/bootstrap"),
        import("@app/common/db"),
        import("@app/common/events"),
        import("@app/identity"),
        import("@app/todo"),
      ]);

      const infra = createInfrastructure({ enableWorkers: false });
      const { authPolicy } = createSharedPolicies({
        permissions: [identityPkg.identityPermissionDeclaration, todoPkg.todoPermissionDeclaration],
        publicErrors: [identityPkg.IDENTITY_PUBLIC_ERRORS, todoPkg.TODO_PUBLIC_ERRORS],
      });

      const todoStore = todoPkg.createKyselyTodoStore(infra.db);
      const userStore = identityPkg.createKyselyUserStore(infra.db);
      const userReader = identityPkg.createKyselyUserReader(infra.db);
      const sessionStore = identityPkg.createKyselySessionStore(infra.db);
      const hasher = identityPkg.createArgon2PasswordHasher();
      const rateLimiter = identityPkg.createRedisRateLimiter(infra.redis);

      const subscriptions = mergeEventSubscriptions([
        identityPkg.createIdentitySubscriptions(),
        todoPkg.createTodoSubscriptions({ todoStore }),
      ]);
      const inProcess = createInProcessEventBus(subscriptions.inProcess);
      const runInTx = createTxRunner({
        db: infra.db,
        durableEventNames: outboxEventNames(subscriptions),
        publishInProcess: (events) => inProcess.bus.publishMany([...events]),
      });

      const identity = identityPkg.createIdentityApp({
        userStore,
        userReader,
        sessionStore,
        hasher,
        rateLimiter,
        runInTx,
        authPolicy,
      });

      return {
        identity,
        async close() {
          await inProcess.close();
          await infra.close();
        },
      };
    })();
    return runtime;
  };

  return {
    async getIdentityApp() {
      return (await load()).identity;
    },
    async close() {
      if (!runtime) return;
      const loaded = await runtime.catch(() => undefined);
      await loaded?.close();
    },
  };
}
