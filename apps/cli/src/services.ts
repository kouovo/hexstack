import type { AppConfig } from "@app/common/env";
import type { IdentityApp } from "@app/identity";

import type { CliServices } from "./context";

type LoadedRuntime = {
  readonly identity: IdentityApp;
  close(): Promise<void>;
};

/** Lazy composition root for the CLI: Postgres-only, with no Redis, BullMQ, or todo adapters. */
export function createCliServices(config: AppConfig): CliServices {
  let runtime: Promise<LoadedRuntime> | undefined;

  const load = (): Promise<LoadedRuntime> => {
    runtime ??= (async () => {
      const [
        { createPostgresDatabase, createSharedPolicies },
        { createDbTxRunner },
        { createEventRuntime, withDomainEvents },
        identityPkg,
      ] = await Promise.all([
        import("@app/common/bootstrap"),
        import("@app/common/db"),
        import("@app/common/events"),
        import("@app/identity"),
      ]);

      const postgres = createPostgresDatabase(config.db);
      const { authPolicy } = createSharedPolicies({
        permissions: [identityPkg.identityPermissionDeclaration],
        publicErrors: [identityPkg.IDENTITY_PUBLIC_ERRORS],
      });

      const userStore = identityPkg.createKyselyUserStore(postgres.db);
      const userReader = identityPkg.createKyselyUserReader(postgres.db);
      const sessionStore = identityPkg.createKyselySessionStore(postgres.db);
      const hasher = identityPkg.createArgon2PasswordHasher();

      const events = createEventRuntime({
        db: postgres.db,
        domainSubscriptions: identityPkg.createIdentityDomainSubscriptions(),
        integrationSubscriptions: [],
        enableWorkers: false,
      });
      const runInTx = withDomainEvents(createDbTxRunner(postgres.db), events);

      const identity = identityPkg.createIdentityApp({
        userStore,
        userReader,
        sessionStore,
        hasher,
        runInTx,
        authPolicy,
      });

      return {
        identity,
        async close() {
          await events.close();
          await postgres.close();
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
