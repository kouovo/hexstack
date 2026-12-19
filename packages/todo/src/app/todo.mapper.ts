import type { TodoRecord } from "../adapters/todo.repository";
import { TodoId } from "../domain/todo/todo-id.value-object";
import { TodoStatus } from "../domain/todo/todo-status.value-object";
import { TodoTitle } from "../domain/todo/todo-title.value-object";
import { TodoEntity } from "../domain/todo/todo.entity";
import type { TodoDTO } from "./todo.dto";

// Drivers may hand back timestamps as strings; normalise on the way in.
const toDate = (value: Date | string): Date => new Date(value);
const toNullableDate = (value: Date | string | null): Date | null => (value === null ? null : new Date(value));

export function toTodoEntity(record: TodoRecord): TodoEntity {
  return TodoEntity.rehydrate({
    id: TodoId.rehydrate(record.id),
    title: TodoTitle.rehydrate(record.title),
    status: TodoStatus.create(record.status).unwrap("Stored todo status must be a known status"),
    completedAt: toNullableDate(record.completed_at),
    completionNotifiedAt: toNullableDate(record.completion_notified_at),
    createdAt: toDate(record.created_at),
    updatedAt: toDate(record.updated_at),
  });
}

export function toTodoRecord(todo: TodoEntity): TodoRecord {
  return {
    id: todo.id.value,
    title: todo.title.value,
    status: todo.status.value,
    completed_at: todo.completedAt,
    completion_notified_at: todo.completionNotifiedAt,
    created_at: todo.createdAt,
    updated_at: todo.updatedAt,
  };
}

export function toTodoDTO(todo: TodoEntity): TodoDTO {
  return {
    id: todo.id.value,
    title: todo.title.value,
    status: todo.status.value,
    completedAt: todo.completedAt?.toISOString() ?? null,
    completionNotifiedAt: todo.completionNotifiedAt?.toISOString() ?? null,
    createdAt: todo.createdAt.toISOString(),
    updatedAt: todo.updatedAt.toISOString(),
  };
}
