import { Result } from "better-result";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { createTestDatabase, type TestDatabase } from "../db/testing";
import { unwrapKyselyTx } from "../db/tx";
import { defineDomainEvent, defineIntegrationEvent } from "../ddd/events";
import { ConflictError } from "../errors/common.errors";
import { z } from "../zod";
import { appendOutboxEvents, OUTBOX_TABLE } from "./outbox-store";
import { withDomainEvents } from "./transactional";

const LocalFact = defineDomainEvent("test.local-fact", z.object({ id: z.string() }));
const PublicFact = defineIntegrationEvent("test.public-fact.v1", z.object({ id: z.string() }));

let testDb: TestDatabase;
const TABLE = "tx_events_test";

beforeAll(async () => {
  testDb = await createTestDatabase();
  await testDb.pglite.exec(`CREATE TABLE ${TABLE} (id TEXT PRIMARY KEY)`);
}, 30_000);
beforeEach(async () => {
  await testDb.pglite.exec(`DELETE FROM ${TABLE}; DELETE FROM ${OUTBOX_TABLE}`);
});
afterAll(async () => {
  await testDb?.close();
});

const rows = async () => (await testDb.pglite.query<{ id: string }>(`SELECT id FROM ${TABLE} ORDER BY id`)).rows.map(({ id }) => id);
const outboxCount = async () =>
  Number((await testDb.pglite.query<{ count: string }>(`SELECT count(*) AS count FROM ${OUTBOX_TABLE}`)).rows[0]?.count ?? 0);

test("commits writes and integration events atomically, then dispatches domain events in-process", async () => {
  const dispatchInProcess = vi.fn(async () => {});
  const runInTx = withDomainEvents(testDb.runDbTx, { appendOutbox: appendOutboxEvents, dispatchInProcess });

  const domainEvent = LocalFact.create({ id: "1" }, "evt_d");
  const integrationEvent = PublicFact.create({ id: "1" }, { id: "evt_i" });

  const res = await runInTx(async (tx) => {
    await sql`INSERT INTO ${sql.table(TABLE)} (id) VALUES (${"committed"})`.execute(unwrapKyselyTx(tx));
    return Result.ok({ value: "ok", domainEvents: [domainEvent], integrationEvents: [integrationEvent] });
  });

  expect(res).toEqual(Result.ok("ok"));
  expect(await rows()).toEqual(["committed"]);
  expect(await outboxCount()).toBe(1);
  expect(dispatchInProcess).toHaveBeenCalledExactlyOnceWith([domainEvent]);
});

test("Err rolls back writes and outbox and skips in-process dispatch", async () => {
  const dispatchInProcess = vi.fn(async () => {});
  const runInTx = withDomainEvents(testDb.runDbTx, { appendOutbox: appendOutboxEvents, dispatchInProcess });
  const failure = new ConflictError("nope");

  const res = await runInTx(async (tx) => {
    await sql`INSERT INTO ${sql.table(TABLE)} (id) VALUES (${"rolled-back"})`.execute(unwrapKyselyTx(tx));
    return Result.err(failure);
  });

  expect(Result.isError(res) && res.error).toBe(failure);
  expect(await rows()).toEqual([]);
  expect(await outboxCount()).toBe(0);
  expect(dispatchInProcess).not.toHaveBeenCalled();
});

test("failing outbox append rolls back business writes and skips in-process dispatch", async () => {
  const dispatchInProcess = vi.fn(async () => {});
  const runInTx = withDomainEvents(testDb.runDbTx, {
    appendOutbox: async () => {
      throw new Error("outbox failed");
    },
    dispatchInProcess,
  });

  await expect(
    runInTx(async (tx) => {
      await sql`INSERT INTO ${sql.table(TABLE)} (id) VALUES (${"rolled-back"})`.execute(unwrapKyselyTx(tx));
      return Result.ok({
        value: "ok",
        domainEvents: [LocalFact.create({ id: "1" })],
        integrationEvents: [PublicFact.create({ id: "1" })],
      });
    }),
  ).rejects.toThrow("outbox failed");

  expect(await rows()).toEqual([]);
  expect(dispatchInProcess).not.toHaveBeenCalled();
});
