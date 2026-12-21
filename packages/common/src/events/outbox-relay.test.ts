import { Result } from "better-result";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { createTestDatabase, type TestDatabase } from "../db/testing";
import { defineIntegrationEvent } from "../ddd/events";
import { z } from "../zod";
import { groupIntegrationQueuesByEvent, planOutboxBatch } from "./outbox-plan";
import { createOutboxRelay } from "./outbox-relay";
import { appendOutboxEvents, OUTBOX_TABLE } from "./outbox-store";
import { subscribeIntegration } from "./subscription";

const ThingDone = defineIntegrationEvent("test.thing-done.v1", z.object({ thingId: z.string(), doneAt: z.string() }));
const ThingGone = defineIntegrationEvent("test.thing-gone.v1", z.object({ thingId: z.string() }));
const UnknownEvent = defineIntegrationEvent("test.unknown.v1", z.object({ id: z.string() }));

const noop = () => {};

let testDb: TestDatabase;

beforeAll(async () => {
  testDb = await createTestDatabase();
}, 30_000);
beforeEach(async () => {
  await testDb.pglite.exec(`DELETE FROM ${OUTBOX_TABLE}`);
});
afterAll(async () => {
  await testDb?.close();
});

const outboxRowCount = async () =>
  Number((await testDb.pglite.query<{ count: string }>(`SELECT count(*) AS count FROM ${OUTBOX_TABLE}`)).rows[0]?.count ?? 0);

describe("planOutboxBatch (pure)", () => {
  test("maps known rows to deterministic jobs and defers unknown events without throwing", () => {
    const queues = groupIntegrationQueuesByEvent([
      subscribeIntegration(ThingDone, "billing", noop),
      subscribeIntegration(ThingDone, "email", noop),
    ]);

    const plan = planOutboxBatch(
      [
        {
          id: "1",
          event_id: "evt_1",
          event_name: ThingDone.name,
          payload: { thingId: "t1", doneAt: "2024-01-01T00:00:00.000Z" },
          correlation_id: "corr_1",
          created_at: new Date(),
        },
        {
          id: "2",
          event_id: "evt_2",
          event_name: "test.future.v2",
          payload: {},
          correlation_id: null,
          created_at: new Date(),
        },
      ],
      queues,
      { attempts: 5, backoffDelayMs: 500 },
    );

    expect(plan.deleteIds).toEqual(["1"]);
    expect(plan.deferredEventNames).toEqual(["test.future.v2"]);
    expect(plan.jobs).toEqual([
      {
        queue: "billing",
        data: { eventId: "evt_1", correlationId: "corr_1", payload: { thingId: "t1", doneAt: "2024-01-01T00:00:00.000Z" } },
        options: { jobId: "billing__evt_1", attempts: 5, backoffDelayMs: 500 },
      },
      {
        queue: "email",
        data: { eventId: "evt_1", correlationId: "corr_1", payload: { thingId: "t1", doneAt: "2024-01-01T00:00:00.000Z" } },
        options: { jobId: "email__evt_1", attempts: 5, backoffDelayMs: 500 },
      },
    ]);
  });
});

function setup() {
  const dispatcher = {
    enqueue: vi.fn(async () => {}),
    registerJob: vi.fn(),
    scheduleRepeat: vi.fn(),
    unscheduleRepeat: vi.fn(),
    close: vi.fn(async () => {}),
  };
  const relay = createOutboxRelay({
    db: testDb.db,
    subscriptions: [
      subscribeIntegration(ThingDone, "billing", noop),
      subscribeIntegration(ThingDone, "email", noop),
      subscribeIntegration(ThingGone, "audit", noop),
    ],
    dispatcher,
    pollIntervalMs: 10,
    errorBackoffMs: 10,
    jobAttempts: 3,
    jobBackoffMs: 100,
  });
  return { dispatcher, relay };
}

describe("createOutboxRelay (PGlite)", () => {
  test("fans out an integration event to every subscription with deterministic job ids and deletes the outbox row", async () => {
    const { dispatcher, relay } = setup();
    const doneAt = "2024-01-01T00:00:00.000Z";
    await testDb.runDbTx(async (tx) => {
      await appendOutboxEvents(tx, [ThingDone.create({ thingId: "t1", doneAt }, { id: "event_1", correlationId: "c1" })]);
      return Result.ok(undefined);
    });

    const step = await relay.relayOnce();
    expect(step).toEqual({ claimed: 1, relayed: 1, deferred: 0 });
    expect(await outboxRowCount()).toBe(0);
    expect(dispatcher.enqueue).toHaveBeenCalledTimes(2);
    expect(dispatcher.enqueue).toHaveBeenCalledWith(
      "billing",
      { eventId: "event_1", correlationId: "c1", payload: { thingId: "t1", doneAt } },
      { jobId: "billing__event_1", attempts: 3, backoffDelayMs: 100 },
    );
    expect(dispatcher.enqueue).toHaveBeenCalledWith(
      "email",
      { eventId: "event_1", correlationId: "c1", payload: { thingId: "t1", doneAt } },
      { jobId: "email__event_1", attempts: 3, backoffDelayMs: 100 },
    );
  });

  test("a failed enqueue rolls back the relay transaction so the outbox row stays for retry", async () => {
    const { dispatcher, relay } = setup();
    await testDb.runDbTx(async (tx) => {
      await appendOutboxEvents(tx, [ThingGone.create({ thingId: "t1" }, { id: "event_1" })]);
      return Result.ok(undefined);
    });

    dispatcher.enqueue.mockRejectedValueOnce(new Error("redis down"));
    await expect(relay.relayOnce()).rejects.toThrow("redis down");
    expect(await outboxRowCount()).toBe(1);

    const retry = await relay.relayOnce();
    expect(retry).toEqual({ claimed: 1, relayed: 1, deferred: 0 });
    expect(await outboxRowCount()).toBe(0);
  });

  test("an unknown integration event is deferred cleanly (kept in outbox, no throw) while known events relay", async () => {
    const { dispatcher, relay } = setup();
    await testDb.runDbTx(async (tx) => {
      await appendOutboxEvents(tx, [
        UnknownEvent.create({ id: "u1" }, { id: "event_u" }),
        ThingGone.create({ thingId: "t2" }, { id: "event_2" }),
      ]);
      return Result.ok(undefined);
    });

    const step = await relay.relayOnce();
    expect(step).toEqual({ claimed: 2, relayed: 1, deferred: 1 });
    expect(await outboxRowCount()).toBe(1);
    expect(dispatcher.enqueue).toHaveBeenCalledExactlyOnceWith(
      "audit",
      { eventId: "event_2", payload: { thingId: "t2" } },
      { jobId: "audit__event_2", attempts: 3, backoffDelayMs: 100 },
    );
  });

  test("start() drains queued rows and close() stops the polling loop promptly", async () => {
    const { dispatcher, relay } = setup();
    await testDb.runDbTx(async (tx) => {
      await appendOutboxEvents(tx, [ThingGone.create({ thingId: "t3" }, { id: "event_3" })]);
      return Result.ok(undefined);
    });

    await relay.start();
    await vi.waitFor(() => expect(dispatcher.enqueue).toHaveBeenCalledOnce());
    await relay.close();
    expect(await outboxRowCount()).toBe(0);
  });
});
