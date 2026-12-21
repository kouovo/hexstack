import { Result } from "better-result";
import { describe, expect, test } from "vitest";

import { TodoArchivedEvent } from "./events/todo-archived.event";
import { TodoCompletedEvent } from "./events/todo-completed.event";
import { TodoCreatedEvent } from "./events/todo-created.event";
import { archiveTodo, completeTodo, createTodo } from "./todo";
import { parseTodoId } from "./todo-id";
import { parseTodoStatus } from "./todo-status";
import { parseTodoTitle } from "./todo-title";
import { TodoIdRequiredError, TodoStatusInvalidError, TodoTitleInvalidError, TodoTransitionNotAllowedError } from "./todo.errors";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

const errOf = <T, E>(result: Result<T, E>): E => {
  if (Result.isOk(result)) throw new Error("expected Err result");
  return result.error;
};

describe("todo domain functions", () => {
  test("createTodo starts open and emits TodoCreatedEvent", () => {
    const title = ok(parseTodoTitle("Write the README"));
    const { todo, events } = createTodo(title);
    expect(todo.status).toBe("open");
    expect(events).toEqual([
      expect.objectContaining({ kind: "domain", name: TodoCreatedEvent.name, payload: { todoId: todo.id, title: todo.title } }),
    ]);
  });

  test("completeTodo moves open -> completed without mutating the input and emits TodoCompletedEvent", () => {
    const { todo: open } = createTodo(ok(parseTodoTitle("Ship FP")));
    const at = new Date("2024-01-01T00:00:00Z");
    const { todo: completed, events } = ok(completeTodo(open, at));

    expect(open.status).toBe("open");
    expect(completed.status).toBe("completed");
    expect(completed.completedAt).toEqual(at);
    expect(events[0]).toMatchObject({ kind: "domain", name: TodoCompletedEvent.name, payload: { todoId: open.id, completedAt: at } });
    expect(events[0]!.id).toMatch(/^event/);
  });

  test("completing twice returns Err with context", () => {
    const { todo: open } = createTodo(ok(parseTodoTitle("Once")));
    const completedAt = new Date("2024-01-01T00:00:00Z");
    const { todo: completed } = ok(completeTodo(open, completedAt));

    const err = errOf(completeTodo(completed, new Date("2024-02-01T00:00:00Z")));
    expect(err).toBeInstanceOf(TodoTransitionNotAllowedError);
    expect(err).toMatchObject({
      _tag: "TodoTransitionNotAllowedError",
      todoId: open.id,
      from: "completed",
      to: "completed",
    });
  });

  test("archiveTodo emits TodoArchivedEvent with previousStatus; archiving again returns Err", () => {
    const { todo: open } = createTodo(ok(parseTodoTitle("Archive")));
    const { todo: completed } = ok(completeTodo(open));
    const { todo: archived, events } = ok(archiveTodo(completed));

    expect(archived.status).toBe("archived");
    expect(events[0]).toMatchObject({
      kind: "domain",
      name: TodoArchivedEvent.name,
      payload: { todoId: open.id, previousStatus: "completed" },
    });
    expect(errOf(archiveTodo(archived))).toMatchObject({
      _tag: "TodoTransitionNotAllowedError",
      from: "archived",
      to: "archived",
    });
  });

  test("completing an archived todo returns Err", () => {
    const { todo: open } = createTodo(ok(parseTodoTitle("Archived")));
    const { todo: archived } = ok(archiveTodo(open));
    expect(errOf(completeTodo(archived))).toMatchObject({
      _tag: "TodoTransitionNotAllowedError",
      from: "archived",
      to: "completed",
    });
  });

  test("value parsers validate id, title, and status", () => {
    expect(errOf(parseTodoId("   "))).toBeInstanceOf(TodoIdRequiredError);
    expect(errOf(parseTodoTitle("   "))).toBeInstanceOf(TodoTitleInvalidError);
    expect(errOf(parseTodoTitle("x".repeat(201)))).toBeInstanceOf(TodoTitleInvalidError);
    expect(errOf(parseTodoStatus("unknown"))).toBeInstanceOf(TodoStatusInvalidError);
  });
});
