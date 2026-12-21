import type { Todo } from "../domain/todo/todo";
import { asTodoId } from "../domain/todo/todo-id";
import { parseTodoStatus } from "../domain/todo/todo-status";
import { asTodoTitle } from "../domain/todo/todo-title";
import type { TodoDTO } from "./todo.dto";

/** Stored shape of a todo row. */
export interface TodoRecord {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly completed_at: Date | null;
  readonly completion_notified_at: Date | null;
  readonly created_at: Date;
  readonly updated_at: Date;
}

// Drivers may hand back timestamps as strings; normalise on the way in.
const toDate = (value: Date | string): Date => new Date(value);
const toNullableDate = (value: Date | string | null): Date | null => (value === null ? null : new Date(value));

export function rowToTodo(record: TodoRecord): Todo {
  const status = parseTodoStatus(record.status).unwrap("Stored todo status must be a known status");
  const base = {
    id: asTodoId(record.id),
    title: asTodoTitle(record.title),
    createdAt: toDate(record.created_at),
    updatedAt: toDate(record.updated_at),
  };

  switch (status) {
    case "open":
      return { ...base, status: "open" };
    case "completed": {
      const completedAt = toNullableDate(record.completed_at);
      if (!completedAt) throw new Error(`Corrupt todo row ${record.id}: completed status without completed_at`);
      return {
        ...base,
        status: "completed",
        completedAt,
        completionNotifiedAt: toNullableDate(record.completion_notified_at),
      };
    }
    case "archived":
      return {
        ...base,
        status: "archived",
        completedAt: toNullableDate(record.completed_at),
        completionNotifiedAt: toNullableDate(record.completion_notified_at),
      };
  }
}

export function todoToRow(todo: Todo): TodoRecord {
  return {
    id: todo.id,
    title: todo.title,
    status: todo.status,
    completed_at: todo.status === "open" ? null : todo.completedAt,
    completion_notified_at: todo.status === "open" ? null : todo.completionNotifiedAt,
    created_at: todo.createdAt,
    updated_at: todo.updatedAt,
  };
}

export function toTodoDTO(todo: Todo): TodoDTO {
  return {
    id: todo.id,
    title: todo.title,
    status: todo.status,
    completedAt: todo.status === "open" ? null : (todo.completedAt?.toISOString() ?? null),
    completionNotifiedAt: todo.status === "open" ? null : (todo.completionNotifiedAt?.toISOString() ?? null),
    createdAt: todo.createdAt.toISOString(),
    updatedAt: todo.updatedAt.toISOString(),
  };
}
