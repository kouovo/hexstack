import { composeAuthorizationPolicy } from "@app/common/auth";
import { createCallContext } from "@app/common/context";
import { createFakeTxRunner } from "@app/common/cqrs/testing";
import { createInProcessDispatcher, subscribeDomain } from "@app/common/events";
import { Result } from "better-result";
import { describe, expect, test, vi } from "vitest";

import { createMemoryTodoReader } from "../adapters/todo.reader";
import { createMemoryTodoStore } from "../adapters/todo.store";
import { TodoArchivedEvent } from "../domain/todo/events/todo-archived.event";
import { TodoCompletedEvent } from "../domain/todo/events/todo-completed.event";
import { TodoCreatedEvent } from "../domain/todo/events/todo-created.event";
import { todoPermissionDeclaration } from "../domain/todo/permissions";
import { completeTodo, createTodo } from "../domain/todo/todo";
import { parseTodoTitle } from "../domain/todo/todo-title";
import { TodoCompletedIntegrationEvent } from "../ports/integration-events";
import { createTodoApp } from "./create-todo-app";
import { createNotifyTodoCompletedHandler } from "./event-handlers";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

const authPolicy = composeAuthorizationPolicy([{ roles: ["admin", "member", "viewer"], statements: {} }, todoPermissionDeclaration]);
const adminCtx = createCallContext({
  requestId: "req_test",
  principal: { userId: "usr_1", sessionId: "sess_1", role: "admin" },
});

function setup() {
  const order: string[] = [];
  const outbox = vi.fn(async () => {});
  const domainBus = vi.fn(async () => {});
  const todoStore = createMemoryTodoStore();
  const todoReader = createMemoryTodoReader(() => todoStore.rows.values());
  const runInTx = createFakeTxRunner({
    log: order,
    appendOutbox: outbox,
    dispatchInProcess: domainBus,
  });
  const app = createTodoApp({ todoStore, todoReader, runInTx, authPolicy });
  return { todoStore, order, outbox, domainBus, app };
}

describe("todo use cases", () => {
  test("complete appends TodoCompletedIntegrationEvent to outbox inside tx and dispatches TodoCompletedEvent in-process after commit", async () => {
    const s = setup();
    const created = ok(await s.app.create(adminCtx, { title: "ship it" }));
    expect(s.outbox).not.toHaveBeenCalled();

    const completed = ok(await s.app.complete(adminCtx, { todoId: created.id }));

    expect(completed.status).toBe("completed");
    expect(s.outbox).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({
        kind: "integration",
        name: TodoCompletedIntegrationEvent.name,
        payload: expect.objectContaining({ todoId: created.id }),
      }),
    ]);
    expect(s.domainBus).toHaveBeenLastCalledWith([expect.objectContaining({ kind: "domain", name: TodoCompletedEvent.name })]);
  });

  test("unknown todo returns Err(TodoNotFoundError) and rolls back", async () => {
    const s = setup();
    expect(await s.app.complete(adminCtx, { todoId: "todo_missing" })).toMatchObject({
      status: "error",
      error: { _tag: "TodoNotFoundError", todoId: "todo_missing" },
    });
    expect(s.order).toEqual(["rollback"]);
  });

  test("completing twice returns Err(TodoTransitionNotAllowedError); no write, outbox row or in-process dispatch", async () => {
    const s = setup();
    const created = ok(await s.app.create(adminCtx, { title: "once" }));
    ok(await s.app.complete(adminCtx, { todoId: created.id }));
    s.outbox.mockClear();
    s.domainBus.mockClear();
    const update = vi.spyOn(s.todoStore, "updateIfStatus");

    expect(await s.app.complete(adminCtx, { todoId: created.id })).toMatchObject({
      status: "error",
      error: { _tag: "TodoTransitionNotAllowedError", from: "completed", to: "completed" },
    });
    expect(update).not.toHaveBeenCalled();
    expect(s.outbox).not.toHaveBeenCalled();
    expect(s.domainBus).not.toHaveBeenCalled();
    expect(s.order.at(-1)).toBe("rollback");
  });

  test("losing the conditional UPDATE race returns Err(TodoModifiedConcurrentlyError); rollback, no outbox append", async () => {
    const s = setup();
    const created = ok(await s.app.create(adminCtx, { title: "race" }));
    s.outbox.mockClear();
    vi.spyOn(s.todoStore, "updateIfStatus").mockResolvedValueOnce(false);

    expect(await s.app.complete(adminCtx, { todoId: created.id })).toMatchObject({
      status: "error",
      error: { _tag: "TodoModifiedConcurrentlyError", todoId: created.id, expectedStatus: "open" },
    });
    expect(s.outbox).not.toHaveBeenCalled();
    expect(s.order.at(-1)).toBe("rollback");
  });

  test("infrastructure failures are thrown unchanged", async () => {
    const s = setup();
    const created = ok(await s.app.create(adminCtx, { title: "db down" }));
    const failure = new Error("connection terminated");
    vi.spyOn(s.todoStore, "updateIfStatus").mockRejectedValueOnce(failure);
    await expect(s.app.complete(adminCtx, { todoId: created.id })).rejects.toBe(failure);
    expect(s.order.at(-1)).toBe("rollback");
  });
});

describe("list query", () => {
  test("optional status filter returns matching todos; no filter returns everything", async () => {
    const s = setup();
    const a = ok(await s.app.create(adminCtx, { title: "a" }));
    ok(await s.app.create(adminCtx, { title: "b" }));
    ok(await s.app.complete(adminCtx, { todoId: a.id }));

    expect(ok(await s.app.list(adminCtx, { limit: 50 })).todos).toHaveLength(2);
    expect(ok(await s.app.list(adminCtx, { status: "completed", limit: 50 })).todos).toEqual([expect.objectContaining({ id: a.id })]);
    expect(ok(await s.app.list(adminCtx, { status: "archived", limit: 50 })).todos).toEqual([]);
  });

  test("a cursor continues after the last row and an invalid cursor returns InvalidInputError", async () => {
    const s = setup();
    const created = [
      ok(await s.app.create(adminCtx, { title: "a" })),
      ok(await s.app.create(adminCtx, { title: "b" })),
      ok(await s.app.create(adminCtx, { title: "c" })),
    ];

    const first = ok(await s.app.list(adminCtx, { limit: 2 }));
    expect(first.todos).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();

    const second = ok(await s.app.list(adminCtx, { limit: 2, cursor: first.nextCursor ?? undefined }));
    expect(second.todos).toHaveLength(1);
    expect(second.nextCursor).toBeNull();

    const seen = [...first.todos, ...second.todos].map((todo) => todo.id);
    expect(new Set(seen)).toEqual(new Set(created.map((todo) => todo.id)));

    expect(await s.app.list(adminCtx, { limit: 2, cursor: "not-a-cursor" })).toMatchObject({
      status: "error",
      error: { _tag: "InvalidInputError", message: "Invalid cursor" },
    });
  });
});

describe("todo async flow", () => {
  test("integration consumer is idempotent: a redelivered job does not notify twice", async () => {
    const { todo: open } = createTodo(ok(parseTodoTitle("x")));
    const { todo: completed } = ok(completeTodo(open));
    const store = createMemoryTodoStore([completed]);
    const spy = vi.spyOn(store, "markCompletionNotified");

    const handler = createNotifyTodoCompletedHandler(store);
    const event = { todoId: completed.id, completedAt: new Date() };
    await handler(event, { id: "evt_1" });
    await handler(event, { id: "evt_1" });

    expect(await Promise.all(spy.mock.results.map((r) => r.value))).toEqual([true, false]);
  });

  test("in-process domain events reach subscribed handlers only after commit", async () => {
    const order: string[] = [];
    const onCreated = vi.fn(() => void order.push(TodoCreatedEvent.name));
    const onCompleted = vi.fn(() => void order.push(TodoCompletedEvent.name));
    const onArchived = vi.fn(() => void order.push(TodoArchivedEvent.name));

    const dispatchInProcess = createInProcessDispatcher([
      subscribeDomain(TodoCreatedEvent, "todo.created.log", onCreated),
      subscribeDomain(TodoCompletedEvent, "todo.completed.log", onCompleted),
      subscribeDomain(TodoArchivedEvent, "todo.archived.log", onArchived),
    ]);

    const todoStore = createMemoryTodoStore();
    const todoReader = createMemoryTodoReader(() => todoStore.rows.values());
    const runInTx = createFakeTxRunner({ log: order, dispatchInProcess });
    const app = createTodoApp({ todoStore, todoReader, runInTx, authPolicy });

    const created = ok(await app.create(adminCtx, { title: "events" }));
    ok(await app.complete(adminCtx, { todoId: created.id }));
    ok(await app.archive(adminCtx, { todoId: created.id }));

    expect(order).toEqual(["commit", "todo.created", "commit", "todo.completed", "commit", "todo.archived"]);
    expect(onCreated).toHaveBeenCalledWith({ todoId: created.id, title: "events" }, expect.objectContaining({ id: expect.any(String) }));
    expect(onCompleted).toHaveBeenCalledWith({ todoId: created.id, completedAt: expect.any(Date) }, expect.anything());
    expect(onArchived).toHaveBeenCalledWith(
      { todoId: created.id, previousStatus: "completed", archivedAt: expect.any(Date) },
      expect.anything(),
    );
  });
});
