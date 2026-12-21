import { defineEvent } from "@millstream/cqrs";
import { Result } from "better-result";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { ConflictError } from "../errors/common.errors";
import { z } from "../zod";
import { createTestDatabase, type TestDatabase } from "./testing";
import { formatStatementTimeout, unwrapKyselyTx } from "./tx-runner";

const DurableEvent = defineEvent("test.durable.v1", z.object({ id: z.string() }));
const BestEffortEvent = defineEvent("test.best-effort.v1", z.object({ id: z.string() }));

let testDb: TestDatabase;
const TABLE = "tx_runner_test";

beforeAll(async () => {
  testDb = await createTestDatabase();
  await testDb.pglite.exec(`CREATE TABLE ${TABLE} (id TEXT PRIMARY KEY)`);
}, 30_000);
beforeEach(async () => {
  await testDb.pglite.exec(`DELETE FROM ${TABLE}`);
  await testDb.pglite.exec(`DELETE FROM millstream_queue_outbox`);
});
afterAll(async () => {
  await testDb?.close();
});

const rows = async () => (await testDb.pglite.query<{ id: string }>(`SELECT id FROM ${TABLE} ORDER BY id`)).rows.map(({ id }) => id);
const outboxCount = async () =>
  Number((await testDb.pglite.query<{ count: string }>(`SELECT count(*) AS count FROM millstream_queue_outbox`)).rows[0]?.count ?? 0);

test("commits writes and appends only durable events to the outbox in the same transaction, then broadcasts all events", async () => {
  const publishInProcess = vi.fn(async () => {});
  const runInTx = testDb.createTxRunner({
    durableEventNames: new Set([DurableEvent.name]),
    publishInProcess,
  });

  const durable = DurableEvent.of({ id: "1" }, { uuid: "evt_1" });
  const bestEffort = BestEffortEvent.of({ id: "2" }, { uuid: "evt_2" });

  const result = await runInTx(async (tx) => {
    await sql`INSERT INTO ${sql.table(TABLE)} (id) VALUES (${"committed"})`.execute(unwrapKyselyTx(tx));
    return Result.ok({ value: "done", events: [durable, bestEffort] });
  });

  expect(result).toEqual(Result.ok("done"));
  expect(await rows()).toEqual(["committed"]);
  expect(await outboxCount()).toBe(1);
  expect(publishInProcess).toHaveBeenCalledExactlyOnceWith([durable, bestEffort]);
});

test("an Err result rolls back writes, appends nothing to outbox, and skips broadcast", async () => {
  const publishInProcess = vi.fn(async () => {});
  const runInTx = testDb.createTxRunner({
    durableEventNames: new Set([DurableEvent.name]),
    publishInProcess,
  });
  const failure = new ConflictError("nope");

  const result = await runInTx(async (tx) => {
    await sql`INSERT INTO ${sql.table(TABLE)} (id) VALUES (${"rolled-back"})`.execute(unwrapKyselyTx(tx));
    return Result.err(failure);
  });

  expect(Result.isError(result) && result.error).toBe(failure);
  expect(await rows()).toEqual([]);
  expect(await outboxCount()).toBe(0);
  expect(publishInProcess).not.toHaveBeenCalled();
});

test("a throwing outbox append rolls back business writes and skips broadcast", async () => {
  const publishInProcess = vi.fn(async () => {});
  const runInTx = testDb.createTxRunner({
    durableEventNames: new Set([DurableEvent.name]),
    appendOutbox: async () => {
      throw new Error("outbox write failed");
    },
    publishInProcess,
  });

  await expect(
    runInTx(async (tx) => {
      await sql`INSERT INTO ${sql.table(TABLE)} (id) VALUES (${"rolled-back"})`.execute(unwrapKyselyTx(tx));
      return Result.ok({ value: "ok", events: [DurableEvent.of({ id: "1" })] });
    }),
  ).rejects.toThrow("outbox write failed");

  expect(await rows()).toEqual([]);
  expect(publishInProcess).not.toHaveBeenCalled();
});

test("a throwing post-commit broadcast is swallowed and committed writes stand", async () => {
  const runInTx = testDb.createTxRunner({
    publishInProcess: async () => {
      throw new Error("broadcast failed");
    },
  });

  const result = await runInTx(async (tx) => {
    await sql`INSERT INTO ${sql.table(TABLE)} (id) VALUES (${"kept"})`.execute(unwrapKyselyTx(tx));
    return Result.ok({ value: 42, events: [BestEffortEvent.of({ id: "1" })] });
  });

  expect(result).toEqual(Result.ok(42));
  expect(await rows()).toEqual(["kept"]);
});

test("formatStatementTimeout rejects non-positive or non-finite values", () => {
  expect(formatStatementTimeout(1500.9)).toBe("1500ms");
  expect(() => formatStatementTimeout(0)).toThrow();
  expect(() => formatStatementTimeout(-10)).toThrow();
  expect(() => formatStatementTimeout(Number.NaN)).toThrow();
});
