import { DomainEventTracker } from "@app/common/cqrs";
import { FakeApplicationTransaction, parsedHandler } from "@app/common/cqrs/testing";
import { outboxEventNames } from "@app/common/events";
import { pageOf } from "@app/common/pagination";
import { Result } from "better-result";
import { describe, expect, test, vi } from "vitest";

import type { TodoReader } from "../adapters/todo.reader";
import type { TodoRepository } from "../adapters/todo.repository";
import { TodoCompletedEvent } from "../domain/todo/events/todo-completed.event";
import type { TodoSpecification } from "../domain/todo/specs/todo.specification";
import type { TodoId } from "../domain/todo/todo-id.value-object";
import type { TodoStatusValue } from "../domain/todo/todo-status.value-object";
import { TodoTitle } from "../domain/todo/todo-title.value-object";
import { TodoEntity } from "../domain/todo/todo.entity";
import { TODO_SUBSCRIPTIONS } from "../ports/events";
import { CompleteTodoCommandHandler, completeTodoCommand } from "./command/complete-todo.command";
import { CreateTodoCommandHandler, createTodoCommand } from "./command/create-todo.command";
import { NotifyTodoCompletedEventHandler } from "./event/notify-todo-completed-event.handler";
import { ListTodosQueryHandler, listTodosQuery } from "./query/list-todos.query";
import { toTodoDTO } from "./todo.mapper";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

/** Same conditional-update and tracking contract as the SQL adapter; `status`/`notified` model the stored columns. */
class InMemoryTodoRepository implements TodoRepository {
  readonly rows = new Map<string, { status: TodoStatusValue; notified: boolean; todo: TodoEntity }>();

  /** Without a tracker (fixtures), events are not published. */
  constructor(private readonly events?: DomainEventTracker) {}

  async insert(todo: TodoEntity) {
    this.events?.track(todo);
    this.rows.set(todo.id.value, { status: todo.status.value, notified: false, todo });
  }
  async findOne(spec: TodoSpecification) {
    return [...this.rows.values()].map((row) => row.todo).find((todo) => spec.isSatisfiedBy(todo));
  }
  async updateIfStatus(todo: TodoEntity, expected: TodoStatusValue) {
    const row = this.rows.get(todo.id.value);
    if (!row || row.status !== expected) return false;
    this.rows.set(todo.id.value, { ...row, status: todo.status.value, todo });
    this.events?.track(todo);
    return true;
  }
  async markCompletionNotified(id: TodoId) {
    const row = this.rows.get(id.value);
    if (!row || row.status !== "completed" || row.notified) return false;
    row.notified = true;
    return true;
  }
}

function setup() {
  const order: string[] = [];
  const transaction = new FakeApplicationTransaction(order);
  const outbox = { publishMany: vi.fn(async () => []) };
  const eventBus = { publishMany: vi.fn(async () => []) };
  const repo = new InMemoryTodoRepository(new DomainEventTracker(transaction, outbox, eventBus, outboxEventNames(TODO_SUBSCRIPTIONS)));
  const create = new CreateTodoCommandHandler(repo, transaction);
  const complete = new CompleteTodoCommandHandler(repo, transaction);
  const reader: TodoReader = {
    list: async ({ status, limit, cursor }) => {
      const rows = [...repo.rows.values()]
        .map(({ todo }) => toTodoDTO(todo))
        .filter((todo) => status === undefined || todo.status === status)
        .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        .filter(
          (todo) =>
            cursor === undefined || todo.createdAt < cursor.createdAt || (todo.createdAt === cursor.createdAt && todo.id < cursor.id),
        );
      const page = pageOf(rows, limit, (todo) => ({ createdAt: todo.createdAt, id: todo.id }));
      return { todos: page.items, nextCursor: page.nextCursor };
    },
  };
  const list = new ListTodosQueryHandler(reader);
  return {
    repo,
    order,
    eventBus,
    outbox,
    create: parsedHandler(createTodoCommand, (input) => create.execute(input)),
    complete: parsedHandler(completeTodoCommand, (input) => complete.execute(input)),
    list: parsedHandler(listTodosQuery, (input) => list.execute(input)),
  };
}

describe("todo use cases", () => {
  test("complete publishes TodoCompletedEvent to the outbox inside the transaction", async () => {
    const s = setup();
    const created = ok(await s.create.execute({ title: "ship it" }));
    s.outbox.publishMany.mockClear();

    const completed = ok(await s.complete.execute({ todoId: created.id }));

    expect(completed.status).toBe("completed");
    expect(s.outbox.publishMany).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ event: TodoCompletedEvent, payload: expect.objectContaining({ todoId: created.id }) }),
    ]);
    // Everything is broadcast after commit, the durable event included.
    expect(s.eventBus.publishMany).toHaveBeenLastCalledWith([expect.objectContaining({ event: TodoCompletedEvent })]);
  });

  test("unknown todo returns Err(TodoNotFoundError) and rolls back", async () => {
    const s = setup();
    expect(await s.complete.execute({ todoId: "todo_missing" })).toMatchObject({
      status: "error",
      error: {
        _tag: "TodoNotFoundError",
        todoId: "todo_missing",
      },
    });
    expect(s.order).toEqual(["rollback"]);
  });

  test("completing twice returns Err(TodoTransitionNotAllowedError); no write, outbox row or broadcast", async () => {
    const s = setup();
    const created = ok(await s.create.execute({ title: "once" }));
    ok(await s.complete.execute({ todoId: created.id }));
    s.outbox.publishMany.mockClear();
    s.eventBus.publishMany.mockClear();
    const update = vi.spyOn(s.repo, "updateIfStatus");

    expect(await s.complete.execute({ todoId: created.id })).toMatchObject({
      status: "error",
      error: {
        _tag: "TodoTransitionNotAllowedError",
        from: "completed",
        to: "completed",
      },
    });
    expect(update).not.toHaveBeenCalled();
    expect(s.outbox.publishMany).not.toHaveBeenCalled();
    expect(s.eventBus.publishMany).not.toHaveBeenCalled();
    expect(s.order.at(-1)).toBe("rollback");
  });

  test("losing the conditional UPDATE race returns Err(TodoModifiedConcurrentlyError); rollback, no outbox append", async () => {
    const s = setup();
    const created = ok(await s.create.execute({ title: "race" }));
    s.outbox.publishMany.mockClear();
    vi.spyOn(s.repo, "updateIfStatus").mockResolvedValueOnce(false);
    expect(await s.complete.execute({ todoId: created.id })).toMatchObject({
      status: "error",
      error: {
        _tag: "TodoModifiedConcurrentlyError",
        todoId: created.id,
        expectedStatus: "open",
      },
    });
    expect(s.outbox.publishMany).not.toHaveBeenCalled();
    expect(s.order.at(-1)).toBe("rollback");
  });

  test("infrastructure failures are thrown unchanged", async () => {
    const s = setup();
    const created = ok(await s.create.execute({ title: "db down" }));
    const failure = new Error("connection terminated");
    vi.spyOn(s.repo, "updateIfStatus").mockRejectedValueOnce(failure);
    await expect(s.complete.execute({ todoId: created.id })).rejects.toBe(failure);
    expect(s.order.at(-1)).toBe("rollback");
  });
});

describe("list query", () => {
  test("optional status filter becomes a spec; no filter returns everything", async () => {
    const s = setup();
    const a = ok(await s.create.execute({ title: "a" }));
    ok(await s.create.execute({ title: "b" }));
    ok(await s.complete.execute({ todoId: a.id }));

    expect(ok(await s.list.execute({ limit: 50 })).todos).toHaveLength(2);
    expect(ok(await s.list.execute({ status: "completed", limit: 50 })).todos).toEqual([expect.objectContaining({ id: a.id })]);
    expect(ok(await s.list.execute({ status: "archived", limit: 50 })).todos).toEqual([]);
  });

  test("a cursor continues after the last row and an invalid cursor fails validation", async () => {
    const s = setup();
    const created = [
      ok(await s.create.execute({ title: "a" })),
      ok(await s.create.execute({ title: "b" })),
      ok(await s.create.execute({ title: "c" })),
    ];

    const first = ok(await s.list.execute({ limit: 2 }));
    expect(first.todos).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();

    const second = ok(await s.list.execute({ limit: 2, cursor: first.nextCursor ?? undefined }));
    expect(second.todos).toHaveLength(1);
    expect(second.nextCursor).toBeNull();

    const seen = [...first.todos, ...second.todos].map((todo) => todo.id);
    expect(new Set(seen)).toEqual(new Set(created.map((todo) => todo.id)));

    await expect(s.list.execute({ limit: 2, cursor: "not-a-cursor" })).rejects.toThrow("Invalid cursor");
  });
});

describe("todo async flow", () => {
  test("outbox handler is idempotent: a redelivered job does not notify twice", async () => {
    const repo = new InMemoryTodoRepository();
    const todo = TodoEntity.create(TodoTitle.create("x").unwrap());
    await repo.insert(todo);
    todo.complete().unwrap();
    await repo.updateIfStatus(todo, "open");
    const spy = vi.spyOn(repo, "markCompletionNotified");

    const handler = new NotifyTodoCompletedEventHandler(repo);
    const event = { todoId: todo.id.value, completedAt: new Date() };
    await handler.handle(event);
    await handler.handle(event);

    expect(await Promise.all(spy.mock.results.map((r) => r.value))).toEqual([true, false]);
  });
});
