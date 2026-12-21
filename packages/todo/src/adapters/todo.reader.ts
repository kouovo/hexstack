import type { SqlQueryBuilder } from "@app/common/db";
import { pageOf } from "@app/common/pagination";
import { sql, type Kysely } from "kysely";

import type { ListTodosFilter, TodoReader } from "../app/ports";
import type { TodoDTO } from "../app/todo.dto";
import { toTodoDTO as domainToTodoDTO } from "../app/todo.mapper";
import type { Todo } from "../domain/todo/todo";
import type { TodoStatus } from "../domain/todo/todo-status";
import { TODO_TABLE, type TodoDatabase } from "./todo.database";

type TodoListRow = {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly completed_at: Date | string | null;
  readonly completion_notified_at: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
};

const iso = (value: Date | string) => new Date(value).toISOString();
const isoOrNull = (value: Date | string | null) => (value === null ? null : iso(value));

const rowToTodoDTO = (row: TodoListRow): TodoDTO => ({
  id: row.id,
  title: row.title,
  status: row.status as TodoStatus,
  completedAt: isoOrNull(row.completed_at),
  completionNotifiedAt: isoOrNull(row.completion_notified_at),
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

/** Kysely implementation of TodoReader; reads DTO columns directly without hydrating domain types. */
export function createKyselyTodoReader(db: SqlQueryBuilder): TodoReader {
  const typedDb = db as Kysely<TodoDatabase>;

  return {
    async list({ status, limit, cursor }: ListTodosFilter) {
      const base = typedDb
        .selectFrom(TODO_TABLE)
        .select(["id", "title", "status", "completed_at", "completion_notified_at", "created_at", "updated_at"])
        .orderBy("created_at", "desc")
        .orderBy("id", "desc")
        .limit(limit + 1);
      const filtered = status === undefined ? base : base.where("status", "=", status);
      // Keyset pagination: continue strictly after the full ordering tuple of the previous page's last row.
      const query =
        cursor === undefined
          ? filtered
          : filtered.where(sql<boolean>`(created_at, id) < (${cursor.createdAt}::timestamptz, ${cursor.id}::text)`);
      const rows = (await query.execute()) as unknown as TodoListRow[];
      const page = pageOf(rows, limit, (row) => ({ createdAt: iso(row.created_at), id: row.id }));
      return { todos: page.items.map(rowToTodoDTO), nextCursor: page.nextCursor };
    },
  };
}

/** In-memory TodoReader for unit and contract tests, using the same ordering and keyset cursor semantics. */
export function createMemoryTodoReader(getTodos: () => Iterable<Todo>): TodoReader {
  return {
    async list({ status, limit, cursor }: ListTodosFilter) {
      const rows = [...getTodos()]
        .map(domainToTodoDTO)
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
}
