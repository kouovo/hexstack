import type { TodoStatusValue } from "../domain/todo/todo-status.value-object";

/** Public shape of a todo; timestamps are ISO strings and no domain objects leak out. */
export interface TodoDTO {
  id: string;
  title: string;
  status: TodoStatusValue;
  completedAt: string | null;
  completionNotifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One keyset page of todos; `nextCursor` is null on the last page. */
export interface TodoPage {
  todos: TodoDTO[];
  nextCursor: string | null;
}
