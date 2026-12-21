import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import type { RunDbTx, RunInTx } from "../../cqrs/tx";
import { appendOutboxEvents, withDomainEvents } from "../../events";
import { createKyselyQueryBuilder, type SqlQueryBuilder } from "../kysely";
import { createDbTxRunner } from "../tx";
import { PgliteDialect } from "./pglite-dialect";

/** The same migration files production applies (`pnpm db:migrate`). */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL("../../../../../apps/api/drizzle/postgres", import.meta.url));

export interface TestDatabase {
  readonly pglite: PGlite;
  readonly db: SqlQueryBuilder;
  /** Pure SQL transaction runner (no event plumbing). */
  readonly runDbTx: RunDbTx;
  /** SQL transaction runner composed with outbox append. */
  readonly runInTx: RunInTx;
  close(): Promise<void>;
}

/** PGlite is single-connection: concurrent transactions cannot be tested, conditional UPDATEs are tested sequentially. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const pglite = new PGlite();
  await migrate(drizzle(pglite), { migrationsFolder: MIGRATIONS_FOLDER });
  const db = createKyselyQueryBuilder(new PgliteDialect(pglite));
  const runDbTx = createDbTxRunner(db);
  const runInTx = withDomainEvents(runDbTx, { appendOutbox: appendOutboxEvents });
  return {
    pglite,
    db,
    runDbTx,
    runInTx,
    close: async () => {
      await db.destroy();
      await pglite.close().catch(() => undefined);
    },
  };
}
