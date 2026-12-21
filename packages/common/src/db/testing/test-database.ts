import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import { PostgresJSDialect } from "kysely-postgres-js";
import postgres from "postgres";

import type { RunDbTx, RunInTx } from "../../cqrs/tx";
import { appendOutboxEvents, withDomainEvents } from "../../events";
import { createKyselyQueryBuilder, type SqlQueryBuilder } from "../kysely";
import { createDbTxRunner } from "../tx";
import { PgliteDialect } from "./pglite-dialect";

/** The same migration files production applies (`pnpm db:migrate`). */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL("../../../../../apps/api/drizzle/postgres", import.meta.url));

export interface TestDatabase {
  readonly backend: "pglite" | "postgres";
  readonly db: SqlQueryBuilder;
  /** Pure SQL transaction runner (no event plumbing). */
  readonly runDbTx: RunDbTx;
  /** SQL transaction runner composed with outbox append. */
  readonly runInTx: RunInTx;
  /** Executes one or more SQL statements (e.g. table setup or truncation). */
  exec(sqlText: string): Promise<void>;
  /** Executes a raw SQL query for test assertions. */
  query<Row extends Record<string, unknown>>(sqlText: string): Promise<{ readonly rows: Row[] }>;
  close(): Promise<void>;
}

async function createRealPostgresTestDatabase(adminUrl: string): Promise<TestDatabase> {
  const dbName = `hexstack_test_${randomBytes(6).toString("hex")}`;
  const adminPg = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await adminPg.unsafe(`CREATE DATABASE "${dbName}"`);

  const targetUrl = new URL(adminUrl);
  targetUrl.pathname = `/${dbName}`;

  // Use a dedicated connection for drizzle-orm's migrator because drizzle mutates postgres.js serializers in place.
  const migratePg = postgres(targetUrl.toString(), { max: 1, onnotice: () => {} });
  try {
    await migratePostgres(drizzlePostgres(migratePg), { migrationsFolder: MIGRATIONS_FOLDER });
  } catch (err) {
    await migratePg.end().catch(() => undefined);
    await adminPg.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => undefined);
    await adminPg.end().catch(() => undefined);
    throw err;
  }
  await migratePg.end().catch(() => undefined);

  const pg = postgres(targetUrl.toString(), { max: 4, onnotice: () => {} });
  const db = createKyselyQueryBuilder(new PostgresJSDialect({ postgres: pg }));
  const runDbTx = createDbTxRunner(db);
  const runInTx = withDomainEvents(runDbTx, { appendOutbox: appendOutboxEvents });

  return {
    backend: "postgres",
    db,
    runDbTx,
    runInTx,
    exec: async (sqlText) => {
      await pg.unsafe(sqlText).simple();
    },
    query: async <Row extends Record<string, unknown>>(sqlText: string) => {
      const rows = await pg.unsafe(sqlText);
      return { rows: rows as unknown as Row[] };
    },
    close: async () => {
      await db.destroy();
      await pg.end().catch(() => undefined);
      await adminPg.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => undefined);
      await adminPg.end().catch(() => undefined);
    },
  };
}

/**
 * Creates an isolated, migrated Postgres test database:
 * - Uses real Postgres (fresh database per test file) when `TEST_POSTGRES_URL` is set (e.g. CI).
 * - Falls back to in-process PGlite locally so `pnpm test` needs no Docker.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
  const realPostgresUrl = process.env.TEST_POSTGRES_URL?.trim();
  if (realPostgresUrl) {
    return createRealPostgresTestDatabase(realPostgresUrl);
  }

  const pglite = new PGlite();
  await migratePglite(drizzlePglite(pglite), { migrationsFolder: MIGRATIONS_FOLDER });
  const db = createKyselyQueryBuilder(new PgliteDialect(pglite));
  const runDbTx = createDbTxRunner(db);
  const runInTx = withDomainEvents(runDbTx, { appendOutbox: appendOutboxEvents });

  return {
    backend: "pglite",
    db,
    runDbTx,
    runInTx,
    exec: async (sqlText) => {
      await pglite.exec(sqlText);
    },
    query: <Row extends Record<string, unknown>>(sqlText: string) => pglite.query<Row>(sqlText),
    close: async () => {
      await db.destroy();
      await pglite.close().catch(() => undefined);
    },
  };
}
