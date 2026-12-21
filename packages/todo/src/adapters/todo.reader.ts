import { type TransactionManager, injectTransactionManager } from "@app/common/db";
import { inject, singleton } from "@app/common/di";
import { type Cursor, pageOf } from "@app/common/pagination";
import { sql } from "kysely";

import type { TodoDTO, TodoPage } from "../app/todo.dto";
import type { TodoStatusValue } from "../domain/todo/todo-status.value-object";
import { TODO_TABLE, type TodoDatabase } from "./todo.database";

export type ListTodosFilter = {
  status?: TodoStatusValue;
  limit: number;
  cursor?: Cursor;
};

export interface TodoReader {
  /** Newest first by `(created_at, id)`; returns read models directly without hydrating domain aggregates. */
  list(filter: ListTodosFilter): Promise<TodoPage>;
}

export const TODO_READER = Symbol.for("TODO_READER");
export const injectTodoReader = () => inject(TODO_READER);

type TodoListRow = {
  id: string;
  title: string;
  status: string;
  completed_at: Date | string | null;
  completion_notified_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

const iso = (value: Date | string) => new Date(value).toISOString();
const isoOrNull = (value: Date | string | null) => (value === null ? null : iso(value));

const toTodoDTO = (row: TodoListRow): TodoDTO => ({
  id: row.id,
  title: row.title,
  status: row.status as TodoStatusValue,
  completedAt: isoOrNull(row.completed_at),
  completionNotifiedAt: isoOrNull(row.completion_notified_at),
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

@singleton()
export class KyselyTodoReader implements TodoReader {
  constructor(@injectTransactionManager() private readonly transactions: TransactionManager) {}

  async list({ status, limit, cursor }: ListTodosFilter): Promise<TodoPage> {
    const base = this.transactions
      .getExecutor<TodoDatabase>()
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
    return { todos: page.items.map(toTodoDTO), nextCursor: page.nextCursor };
  }
}
