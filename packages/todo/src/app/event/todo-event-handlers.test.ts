import { DomainEventTracker } from "@app/common/cqrs";
import { FakeApplicationTransaction, parsedHandler } from "@app/common/cqrs/testing";
import { container } from "@app/common/di";
import { createInProcessEventBus } from "@app/common/events";
import { outboxEventNames } from "@app/common/events";
import { Result } from "better-result";
import { describe, expect, test, vi } from "vitest";

import type { TodoRepository } from "../../adapters/todo.repository";
import { TodoArchivedEvent } from "../../domain/todo/events/todo-archived.event";
import { TodoCompletedEvent } from "../../domain/todo/events/todo-completed.event";
import { TodoCreatedEvent } from "../../domain/todo/events/todo-created.event";
import type { TodoSpecification } from "../../domain/todo/specs/todo.specification";
import type { TodoEntity } from "../../domain/todo/todo.entity";
import { TODO_SUBSCRIPTIONS } from "../../ports/events";
import { ArchiveTodoCommandHandler, archiveTodoCommand } from "../command/archive-todo.command";
import { CompleteTodoCommandHandler, completeTodoCommand } from "../command/complete-todo.command";
import { CreateTodoCommandHandler, createTodoCommand } from "../command/create-todo.command";
import { TodoArchivedLogEventHandler } from "./todo-archived-log-event.handler";
import { TodoCompletedLogEventHandler } from "./todo-completed-log-event.handler";
import { TodoCreatedLogEventHandler } from "./todo-created-log-event.handler";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

function setup() {
  const order: string[] = [];
  const transaction = new FakeApplicationTransaction(order);
  const outbox = { publishMany: vi.fn(async () => []) };

  const created = container.resolve(TodoCreatedLogEventHandler);
  const completed = container.resolve(TodoCompletedLogEventHandler);
  const archived = container.resolve(TodoArchivedLogEventHandler);
  const spies = {
    created: vi.spyOn(created, "handle").mockImplementation(() => void order.push(TodoCreatedEvent.name)),
    completed: vi.spyOn(completed, "handle").mockImplementation(() => void order.push(TodoCompletedEvent.name)),
    archived: vi.spyOn(archived, "handle").mockImplementation(() => void order.push(TodoArchivedEvent.name)),
  };
  // The real millstream in-process bus, with the app's logging subscriptions.
  const logging = TODO_SUBSCRIPTIONS.inProcess.filter(({ name }) => name.endsWith(".log"));
  const { bus } = createInProcessEventBus(logging, (handler) => container.resolve(handler));
  const events = new DomainEventTracker(transaction, outbox, bus, outboxEventNames(TODO_SUBSCRIPTIONS));
  const todos = new Map<string, TodoEntity>();
  const repo = {
    insert: async (todo: TodoEntity) => (events.track(todo), void todos.set(todo.id.value, todo)),
    findOne: async (spec: TodoSpecification) => [...todos.values()].find((todo) => spec.isSatisfiedBy(todo)),
    updateIfStatus: async (todo: TodoEntity) => (events.track(todo), true),
  } as unknown as TodoRepository;

  const create = new CreateTodoCommandHandler(repo, transaction);
  const complete = new CompleteTodoCommandHandler(repo, transaction);
  const archive = new ArchiveTodoCommandHandler(repo, transaction);
  return {
    order,
    spies,
    bus,
    create: parsedHandler(createTodoCommand, (input) => create.execute(input)),
    complete: parsedHandler(completeTodoCommand, (input) => complete.execute(input)),
    archive: parsedHandler(archiveTodoCommand, (input) => archive.execute(input)),
  };
}

describe("in-process todo event handlers", () => {
  test("each event reaches its subscribed handler through millstream, and only after the transaction commits", async () => {
    const s = setup();
    const todo = ok(await s.create.execute({ title: "events" }));
    ok(await s.complete.execute({ todoId: todo.id }));
    ok(await s.archive.execute({ todoId: todo.id }));

    expect(s.order).toEqual(["commit", "todo.created.v1", "commit", "todo.completed.v1", "commit", "todo.archived.v1"]);
    // Payloads went through JSON and the event schema: dates are real Dates again, and the meta carries the event id.
    expect(s.spies.created).toHaveBeenCalledWith({ todoId: todo.id, title: "events" }, expect.objectContaining({ id: expect.any(String) }));
    expect(s.spies.completed).toHaveBeenCalledWith({ todoId: todo.id, completedAt: expect.any(Date) }, expect.anything());
    expect(s.spies.archived).toHaveBeenCalledWith(
      { todoId: todo.id, previousStatus: "completed", archivedAt: expect.any(Date) },
      expect.anything(),
    );
  });

  test("a failing in-process handler cannot fail the committed command", async () => {
    const s = setup();
    s.spies.created.mockImplementation(() => {
      throw new Error("handler exploded");
    });
    expect(ok(await s.create.execute({ title: "still created" }))).toMatchObject({ status: "open" });
  });

  test("archive goes through the status guard", async () => {
    const s = setup();
    const todo = ok(await s.create.execute({ title: "archive twice" }));
    expect(ok(await s.archive.execute({ todoId: todo.id }))).toMatchObject({ status: "archived" });
    expect(await s.archive.execute({ todoId: todo.id })).toMatchObject({
      status: "error",
      error: {
        _tag: "TodoTransitionNotAllowedError",
        from: "archived",
        to: "archived",
      },
    });
  });
});
