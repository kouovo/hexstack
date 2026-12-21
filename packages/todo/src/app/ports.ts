import type { TxToken } from "@app/common/cqrs";
import type { Cursor } from "@app/common/pagination";

import type { Todo } from "../domain/todo/todo";
import type { TodoId } from "../domain/todo/todo-id";
import type { TodoStatus } from "../domain/todo/todo-status";
import type { TodoPage } from "./todo.dto";

/** Write-side persistence port for todos. Transactional writes take an explicit TxToken. */
export interface TodoStore {
  findById(tx: TxToken, id: TodoId): Promise<Todo | undefined>;
  insert(tx: TxToken, todo: Todo): Promise<void>;
  /** Optimistic concurrency: false when another writer changed the status first. */
  updateIfStatus(tx: TxToken, todo: Todo, expected: TodoStatus): Promise<boolean>;
  /** False when already set or not completed, so redelivered jobs are no-ops. */
  markCompletionNotified(id: TodoId, at: Date): Promise<boolean>;
}

export type ListTodosFilter = {
  readonly status?: TodoStatus;
  readonly limit: number;
  readonly cursor?: Cursor;
};

/** Query-side read model port: returns DTO pages directly without hydrating domain types. */
export interface TodoReader {
  list(filter: ListTodosFilter): Promise<TodoPage>;
}
