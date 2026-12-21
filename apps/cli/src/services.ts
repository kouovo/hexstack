import type { AppConfig } from "@app/common/env";
import type { IdentityApp } from "@app/identity";

import type { CliServices } from "./context";

type LoadedRuntime = {
  readonly identity: IdentityApp;
  close(): Promise<void>;
};

/** Lazy composition root for the CLI: wires only what CLI commands need, receiving parsed config slices. */
export function createCliServices(config: AppConfig): CliServices {
  let runtime: Promise<LoadedRuntime> | undefined;

  const load = (): Promise<LoadedRuntime> => {
    runtime ??= (async () => {
      const [{ createInfrastructure, createSharedPolicies }, { createDbTxRunner }, { createEventRuntime, withDomainEvents }, identityPkg] =
        await Promise.all([
          import("@app/common/bootstrap"),
          import("@app/common/db"),
          import("@app/common/events"),
          import("@app/identity"),
        ]);

      const infra = createInfrastructure({
        db: config.db,
        redis: config.redis,
        enableWorkers: false,
      });
      const { authPolicy } = createSharedPolicies({
        permissions: [identityPkg.identityPermissionDeclaration],
        publicErrors: [identityPkg.IDENTITY_PUBLIC_ERRORS],
      });

      const userStore = identityPkg.createKyselyUserStore(infra.db);
      const userReader = identityPkg.createKyselyUserReader(infra.db);
      const sessionStore = identityPkg.createKyselySessionStore(infra.db);
      const hasher = identityPkg.createArgon2PasswordHasher();
      const rateLimiter = identityPkg.createRedisRateLimiter(infra.redis);

      const events = createEventRuntime({
        db: infra.db,
        domainSubscriptions: identityPkg.createIdentityDomainSubscriptions(),
        integrationSubscriptions: [],
        enableWorkers: false,
      });
      const runInTx = withDomainEvents(createDbTxRunner(infra.db), events);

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
          await events.close();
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
