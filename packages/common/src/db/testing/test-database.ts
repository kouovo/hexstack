import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import type { RunInTx } from "../../cqrs/tx";
import { createKyselyQueryBuilder, type SqlQueryBuilder } from "../kysely";
import { createTxRunner, type TxRunnerDeps } from "../tx-runner";
import { PgliteDialect } from "./pglite-dialect";

/** The same migration files production applies (`pnpm db:migrate`). */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL("../../../../../apps/api/drizzle/postgres", import.meta.url));

export interface TestDatabase {
  readonly pglite: PGlite;
  readonly db: SqlQueryBuilder;
  readonly runInTx: RunInTx;
  createTxRunner(options?: Omit<TxRunnerDeps, "db">): RunInTx;
  close(): Promise<void>;
}

/** PGlite is single-connection: concurrent transactions cannot be tested, conditional UPDATEs are tested sequentially. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const pglite = new PGlite();
  await migrate(drizzle(pglite), { migrationsFolder: MIGRATIONS_FOLDER });
  const db = createKyselyQueryBuilder(new PgliteDialect(pglite));
  const runInTx = createTxRunner({ db });
  return {
    pglite,
    db,
    runInTx,
    createTxRunner: (options = {}) => createTxRunner({ db, ...options }),
    close: async () => {
      await db.destroy();
      await pglite.close().catch(() => undefined);
    },
  };
}
