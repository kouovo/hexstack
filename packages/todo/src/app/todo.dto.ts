import type { TodoStatus } from "../domain/todo/todo-status";

/** Public shape of a todo; timestamps are ISO strings and no domain objects leak out. */
export interface TodoDTO {
  readonly id: string;
  readonly title: string;
  readonly status: TodoStatus;
  readonly completedAt: string | null;
  readonly completionNotifiedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** One keyset page of todos; `nextCursor` is null on the last page. */
export interface TodoPage {
  readonly todos: TodoDTO[];
  readonly nextCursor: string | null;
}
