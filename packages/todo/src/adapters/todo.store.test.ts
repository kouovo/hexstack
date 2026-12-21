import { composeAuthorizationPolicy } from "@app/common/auth";
import { createCallContext } from "@app/common/context";
import { OUTBOX_TOPIC, type TxRunnerDeps } from "@app/common/db";
import { createTestDatabase, type TestDatabase } from "@app/common/db/testing";
import { Message } from "@millstream/core";
import { unwrapEnvelope } from "@millstream/forwarder";
import { Result, TaggedError } from "better-result";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import { createTodoApp } from "../app/create-todo-app";
import { createNotifyTodoCompletedHandler } from "../app/event-handlers";
import { todoToRow } from "../app/todo.mapper";
import { TodoCompletedEvent } from "../domain/todo/events/todo-completed.event";
import { todoPermissionDeclaration } from "../domain/todo/permissions";
import { completeTodo, createTodo } from "../domain/todo/todo";
import { parseTodoId } from "../domain/todo/todo-id";
import { parseTodoTitle } from "../domain/todo/todo-title";
import { TODO_OUTBOX_EVENTS } from "../ports/events";
import { TODO_TABLE } from "./todo.database";
import { createKyselyTodoReader } from "./todo.reader";
import { createKyselyTodoStore } from "./todo.store";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

const authPolicy = composeAuthorizationPolicy([{ roles: ["admin", "member", "viewer"], statements: {} }, todoPermissionDeclaration]);
const adminCtx = createCallContext({
  requestId: "req_sql",
  principal: { userId: "usr_1", sessionId: "sess_1", role: "admin" },
});

const OUTBOX_QUEUE_TABLE = `millstream_queue_${OUTBOX_TOPIC}`;

let testDb: TestDatabase;

beforeAll(async () => {
  testDb = await createTestDatabase();
}, 30_000);
beforeEach(async () => {
  await testDb.pglite.exec(`DELETE FROM ${TODO_TABLE}; DELETE FROM ${OUTBOX_QUEUE_TABLE};`);
});
afterAll(async () => {
  await testDb?.close();
});

type PendingEntry = { id: string; eventName: string; event: Record<string, unknown> };

async function pending(): Promise<PendingEntry[]> {
  const { rows } = await testDb.pglite.query<{ uuid: string; payload: Uint8Array; metadata: Record<string, string> }>(
    `SELECT uuid, payload, metadata FROM ${OUTBOX_QUEUE_TABLE} ORDER BY id`,
  );
  return rows.map((row) => {
    const { destinationTopic, message } = unwrapEnvelope(new Message(row.uuid, Buffer.from(row.payload), row.metadata));
    return {
      id: message.uuid,
      eventName: destinationTopic,
      event: JSON.parse(message.payload.toString("utf8")) as Record<string, unknown>,
    };
  });
}

function makeApp(appendOutbox?: TxRunnerDeps["appendOutbox"]) {
  const todoStore = createKyselyTodoStore(testDb.db);
  const todoReader = createKyselyTodoReader(testDb.db);
  const runInTx = testDb.createTxRunner({
    durableEventNames: new Set(TODO_OUTBOX_EVENTS),
    appendOutbox,
  });
  return { todoStore, runInTx, app: createTodoApp({ todoStore, todoReader, runInTx, authPolicy }) };
}

test("round-trips a todo through the SQL table", async () => {
  const { todoStore, runInTx } = makeApp();
  const at = new Date("2024-01-01T00:00:00.000Z");
  const { todo: open } = createTodo(ok(parseTodoTitle("columns")), { at });
  const { todo: completed } = ok(completeTodo(open, at));

  ok(
    await runInTx(async (tx) => {
      await todoStore.insert(tx, completed);
      return Result.ok({ value: undefined });
    }),
  );

  const loaded = ok(await runInTx(async (tx) => Result.ok({ value: await todoStore.findById(tx, completed.id) })));
  expect(todoToRow(loaded!)).toEqual(todoToRow(completed));
});

test("updateIfStatus only wins against the expected stored status", async () => {
  const { todoStore, runInTx } = makeApp();
  const { todo: open } = createTodo(ok(parseTodoTitle("race")));
  const { todo: completed } = ok(completeTodo(open));

  ok(
    await runInTx(async (tx) => {
      await todoStore.insert(tx, open);
      return Result.ok({ value: undefined });
    }),
  );

  const first = ok(await runInTx(async (tx) => Result.ok({ value: await todoStore.updateIfStatus(tx, completed, "open") })));
  const second = ok(await runInTx(async (tx) => Result.ok({ value: await todoStore.updateIfStatus(tx, completed, "open") })));
  expect(first).toBe(true);
  expect(second).toBe(false);
});

test("markCompletionNotified succeeds once, and only for completed todos", async () => {
  const { todoStore, runInTx } = makeApp();
  const { todo: open } = createTodo(ok(parseTodoTitle("notify")));
  const { todo: completed } = ok(completeTodo(open));

  ok(
    await runInTx(async (tx) => {
      await todoStore.insert(tx, open);
      return Result.ok({ value: undefined });
    }),
  );
  expect(await todoStore.markCompletionNotified(open.id, new Date())).toBe(false);

  ok(
    await runInTx(async (tx) => {
      await todoStore.updateIfStatus(tx, completed, "open");
      return Result.ok({ value: undefined });
    }),
  );
  expect(await todoStore.markCompletionNotified(open.id, new Date())).toBe(true);
  expect(await todoStore.markCompletionNotified(open.id, new Date())).toBe(false);
});

test("complete commits the todo row and its outbox row together", async () => {
  const { app } = makeApp();
  const created = ok(await app.create(adminCtx, { title: "end to end" }));
  expect(await pending()).toEqual([]);

  ok(await app.complete(adminCtx, { todoId: created.id }));
  const [entry] = await pending();
  expect(entry).toMatchObject({ id: expect.stringMatching(/^event/), eventName: TodoCompletedEvent.name });
  expect(entry!.event).toEqual({ todoId: created.id, completedAt: expect.any(String) });
});

test("archive persists the status but writes no outbox row", async () => {
  const { app, todoStore, runInTx } = makeApp();
  const created = ok(await app.create(adminCtx, { title: "archive me" }));
  ok(await app.archive(adminCtx, { todoId: created.id }));
  const loaded = ok(await runInTx(async (tx) => Result.ok({ value: await todoStore.findById(tx, ok(parseTodoId(created.id))) })));
  expect(loaded?.status).toBe("archived");
  expect(await pending()).toEqual([]);
});

test("a failing outbox insert rolls back the status change", async () => {
  const { app, todoStore, runInTx } = makeApp(async () => {
    throw new Error("outbox down");
  });
  const created = ok(await app.create(adminCtx, { title: "atomic" }));

  await expect(app.complete(adminCtx, { todoId: created.id })).rejects.toThrow("outbox down");
  const loaded = ok(await runInTx(async (tx) => Result.ok({ value: await todoStore.findById(tx, ok(parseTodoId(created.id))) })));
  expect(loaded?.status).toBe("open");
});

test("outbox handler is idempotent against the real table", async () => {
  const { app, todoStore, runInTx } = makeApp();
  const created = ok(await app.create(adminCtx, { title: "deliver twice" }));
  ok(await app.complete(adminCtx, { todoId: created.id }));

  const notify = createNotifyTodoCompletedHandler(todoStore);
  await notify({ todoId: created.id, completedAt: new Date() }, { id: "evt_1" });
  const id = ok(parseTodoId(created.id));
  const first = ok(await runInTx(async (tx) => Result.ok({ value: await todoStore.findById(tx, id) })));
  await notify({ todoId: created.id, completedAt: new Date() }, { id: "evt_1" });
  const second = ok(await runInTx(async (tx) => Result.ok({ value: await todoStore.findById(tx, id) })));

  expect(first?.status === "completed" && first.completionNotifiedAt).toBeInstanceOf(Date);
  expect(second?.status === "completed" && second.completionNotifiedAt).toEqual(
    first?.status === "completed" ? first.completionNotifiedAt : null,
  );
});

class ExpectedFailure extends TaggedError("ExpectedFailure")<{ message: string }> {
  readonly kind = "internal";
  readonly retryable = false;
}

test("an Err result after a write rolls the real transaction back: no todo row, no outbox row", async () => {
  const { todoStore, runInTx } = makeApp();
  const { todo: open } = createTodo(ok(parseTodoTitle("never committed")));
  const { todo: completed, events } = ok(completeTodo(open));

  const failure = new ExpectedFailure({ message: "rule broken after the write" });
  const result = await runInTx(async (tx) => {
    await todoStore.insert(tx, completed);
    void events;
    return Result.err(failure);
  });
  expect(Result.isError(result) && result.error).toBe(failure);
  const loaded = ok(await runInTx(async (tx) => Result.ok({ value: await todoStore.findById(tx, completed.id) })));
  expect(loaded).toBeUndefined();
  expect(await pending()).toEqual([]);
});
