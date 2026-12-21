import { Result } from "better-result";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import { ConflictError } from "../errors/common.errors";
import { createTestDatabase, type TestDatabase } from "./testing";
import { formatStatementTimeout, unwrapKyselyTx } from "./tx";

let testDb: TestDatabase;
const TABLE = "db_tx_test";

beforeAll(async () => {
  testDb = await createTestDatabase();
  await testDb.exec(`CREATE TABLE ${TABLE} (id TEXT PRIMARY KEY)`);
}, 30_000);
beforeEach(async () => {
  await testDb.exec(`DELETE FROM ${TABLE}`);
});
afterAll(async () => {
  await testDb?.close();
});

const rows = async () => (await testDb.query<{ id: string }>(`SELECT id FROM ${TABLE} ORDER BY id`)).rows.map(({ id }) => id);

test("uses the expected database backend and commits writes on Ok, rolls back on Err or throw", async () => {
  expect(testDb.backend).toBe(process.env.TEST_POSTGRES_URL ? "postgres" : "pglite");
  const ok = await testDb.runDbTx(async (tx) => {
    await sql`INSERT INTO ${sql.table(TABLE)} (id) VALUES (${"committed"})`.execute(unwrapKyselyTx(tx));
    return Result.ok("done");
  });
  expect(ok).toEqual(Result.ok("done"));
  expect(await rows()).toEqual(["committed"]);

  const failure = new ConflictError("nope");
  const err = await testDb.runDbTx(async (tx) => {
    await sql`INSERT INTO ${sql.table(TABLE)} (id) VALUES (${"rolled-back-err"})`.execute(unwrapKyselyTx(tx));
    return Result.err(failure);
  });
  expect(Result.isError(err) && err.error).toBe(failure);

  await expect(
    testDb.runDbTx(async (tx) => {
      await sql`INSERT INTO ${sql.table(TABLE)} (id) VALUES (${"rolled-back-throw"})`.execute(unwrapKyselyTx(tx));
      throw new Error("boom");
    }),
  ).rejects.toThrow("boom");

  expect(await rows()).toEqual(["committed"]);
});

test("formatStatementTimeout rejects non-positive or non-finite values", () => {
  expect(formatStatementTimeout(1500.9)).toBe("1500ms");
  expect(() => formatStatementTimeout(0)).toThrow();
  expect(() => formatStatementTimeout(-10)).toThrow();
  expect(() => formatStatementTimeout(Number.NaN)).toThrow();
});
