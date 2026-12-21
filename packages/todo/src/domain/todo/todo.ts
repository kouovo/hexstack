import { createDomainEvent } from "@app/common/ddd";
import type { EventItem } from "@millstream/cqrs";
import { Result } from "better-result";

import { TodoArchivedEvent } from "./events/todo-archived.event";
import { TodoCompletedEvent } from "./events/todo-completed.event";
import { TodoCreatedEvent } from "./events/todo-created.event";
import { generateTodoId, type TodoId } from "./todo-id";
import { todoStatusMachine } from "./todo-status";
import type { TodoTitle } from "./todo-title";
import { TodoTransitionNotAllowedError } from "./todo.errors";

type TodoBase = {
  readonly id: TodoId;
  readonly title: TodoTitle;
  readonly createdAt: Date;
  readonly updatedAt: Date;
};

export type OpenTodo = TodoBase & {
  readonly status: "open";
};

export type CompletedTodo = TodoBase & {
  readonly status: "completed";
  readonly completedAt: Date;
  /** Set once by the completion job (TodoStore.markCompletionNotified). */
  readonly completionNotifiedAt: Date | null;
};

export type ArchivedTodo = TodoBase & {
  readonly status: "archived";
  readonly completedAt: Date | null;
  readonly completionNotifiedAt: Date | null;
};

/** Discriminated union: open todos cannot carry completion timestamps. */
export type Todo = OpenTodo | CompletedTodo | ArchivedTodo;

export type TodoWithEvents<T extends Todo = Todo> = {
  readonly todo: T;
  readonly events: readonly EventItem[];
};

/** Creates a new open todo and returns it with its TodoCreatedEvent. */
export function createTodo(title: TodoTitle, options: { readonly id?: TodoId; readonly at?: Date } = {}): TodoWithEvents<OpenTodo> {
  const id = options.id ?? generateTodoId();
  const at = options.at ?? new Date();
  const todo: OpenTodo = {
    id,
    title,
    status: "open",
    createdAt: at,
    updatedAt: at,
  };
  return {
    todo,
    events: [createDomainEvent(TodoCreatedEvent, { todoId: id, title })],
  };
}

/** Transitions an open todo to completed and returns the new value with TodoCompletedEvent. */
export function completeTodo(todo: Todo, at = new Date()): Result<TodoWithEvents<CompletedTodo>, TodoTransitionNotAllowedError> {
  if (!todoStatusMachine.can(todo.status, "completed")) {
    return Result.err(new TodoTransitionNotAllowedError({ todoId: todo.id, from: todo.status, to: "completed" }));
  }
  const next: CompletedTodo = {
    id: todo.id,
    title: todo.title,
    status: "completed",
    completedAt: at,
    completionNotifiedAt: null,
    createdAt: todo.createdAt,
    updatedAt: at,
  };
  return Result.ok({
    todo: next,
    events: [createDomainEvent(TodoCompletedEvent, { todoId: todo.id, completedAt: at })],
  });
}

/** Transitions an open or completed todo to archived and returns the new value with TodoArchivedEvent. */
export function archiveTodo(todo: Todo, at = new Date()): Result<TodoWithEvents<ArchivedTodo>, TodoTransitionNotAllowedError> {
  if (!todoStatusMachine.can(todo.status, "archived")) {
    return Result.err(new TodoTransitionNotAllowedError({ todoId: todo.id, from: todo.status, to: "archived" }));
  }
  const previousStatus = todo.status;
  const next: ArchivedTodo = {
    id: todo.id,
    title: todo.title,
    status: "archived",
    completedAt: todo.status === "open" ? null : todo.completedAt,
    completionNotifiedAt: todo.status === "open" ? null : todo.completionNotifiedAt,
    createdAt: todo.createdAt,
    updatedAt: at,
  };
  return Result.ok({
    todo: next,
    events: [createDomainEvent(TodoArchivedEvent, { todoId: todo.id, previousStatus, archivedAt: at })],
  });
}
