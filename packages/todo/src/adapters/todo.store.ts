import { unwrapKyselyTx, type SqlQueryBuilder } from "@app/common/db";
import type { Kysely } from "kysely";

import type { TodoStore } from "../app/ports";
import { rowToTodo, todoToRow } from "../app/todo.mapper";
import type { Todo } from "../domain/todo/todo";
import type { TodoId } from "../domain/todo/todo-id";
import type { TodoStatus } from "../domain/todo/todo-status";
import { TODO_TABLE, type TodoDatabase } from "./todo.database";

/** Kysely implementation of TodoStore; transactional methods unwrap the explicit TxToken. */
export function createKyselyTodoStore(db: SqlQueryBuilder): TodoStore {
  const typedDb = db as Kysely<TodoDatabase>;

  return {
    async findById(tx, id) {
      const row = await unwrapKyselyTx<TodoDatabase>(tx).selectFrom(TODO_TABLE).selectAll().where("id", "=", id).executeTakeFirst();
      return row ? rowToTodo(row) : undefined;
    },

    async insert(tx, todo) {
      await unwrapKyselyTx<TodoDatabase>(tx).insertInto(TODO_TABLE).values(todoToRow(todo)).execute();
    },

    async updateIfStatus(tx, todo, expected) {
      const values = todoToRow(todo);
      const result = await unwrapKyselyTx<TodoDatabase>(tx)
        .updateTable(TODO_TABLE)
        .set({
          title: values.title,
          status: values.status,
          completed_at: values.completed_at,
          updated_at: values.updated_at,
        })
        .where("id", "=", todo.id)
        .where("status", "=", expected)
        .executeTakeFirst();
      return result.numUpdatedRows > 0n;
    },

    async markCompletionNotified(id, at) {
      const result = await typedDb
        .updateTable(TODO_TABLE)
        .set({ completion_notified_at: at })
        .where("id", "=", id)
        .where("status", "=", "completed")
        .where("completion_notified_at", "is", null)
        .executeTakeFirst();
      return result.numUpdatedRows > 0n;
    },
  };
}

export interface MemoryTodoStore extends TodoStore {
  readonly rows: Map<string, Todo>;
}

/** In-memory TodoStore implementing the same conditional-update and notification contract as SQL. */
export function createMemoryTodoStore(initial: readonly Todo[] = []): MemoryTodoStore {
  const rows = new Map<string, Todo>(initial.map((todo) => [todo.id, todo]));

  return {
    rows,
    async findById(_tx, id: TodoId) {
      return rows.get(id);
    },
    async insert(_tx, todo: Todo) {
      rows.set(todo.id, todo);
    },
    async updateIfStatus(_tx, todo: Todo, expected: TodoStatus) {
      const current = rows.get(todo.id);
      if (!current || current.status !== expected) return false;
      rows.set(todo.id, todo);
      return true;
    },
    async markCompletionNotified(id: TodoId, at: Date) {
      const current = rows.get(id);
      if (!current || current.status !== "completed" || current.completionNotifiedAt !== null) return false;
      rows.set(id, { ...current, completionNotifiedAt: at });
      return true;
    },
  };
}
