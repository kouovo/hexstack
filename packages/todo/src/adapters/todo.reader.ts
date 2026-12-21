import { type TransactionManager, injectTransactionManager } from "@app/common/db";
import { inject, singleton } from "@app/common/di";

import type { TodoDTO } from "../app/todo.dto";
import type { TodoStatusValue } from "../domain/todo/todo-status.value-object";
import { TODO_TABLE, type TodoDatabase } from "./todo.database";

export type ListTodosFilter = {
  status?: TodoStatusValue;
  limit: number;
};

export interface TodoReader {
  /** Newest first; returns read models directly without hydrating domain aggregates. */
  list(filter: ListTodosFilter): Promise<TodoDTO[]>;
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

@singleton()
export class KyselyTodoReader implements TodoReader {
  constructor(@injectTransactionManager() private readonly transactions: TransactionManager) {}

  async list({ status, limit }: ListTodosFilter): Promise<TodoDTO[]> {
    const base = this.transactions
      .getExecutor<TodoDatabase>()
      .selectFrom(TODO_TABLE)
      .select(["id", "title", "status", "completed_at", "completion_notified_at", "created_at", "updated_at"])
      .orderBy("created_at", "desc")
      .orderBy("id", "desc")
      .limit(limit);
    const query = status === undefined ? base : base.where("status", "=", status);
    const rows = (await query.execute()) as unknown as TodoListRow[];
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status as TodoStatusValue,
      completedAt: isoOrNull(row.completed_at),
      completionNotifiedAt: isoOrNull(row.completion_notified_at),
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    }));
  }
}
