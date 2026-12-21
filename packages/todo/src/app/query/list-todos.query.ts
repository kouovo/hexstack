import { defineQuery, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { singleton } from "@app/common/di";
import { type Cursor, cursorInputSchema, decodeCursor } from "@app/common/pagination";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type TodoReader, injectTodoReader } from "../../adapters/todo.reader";
import { TodoStatus, todoStatusSchema } from "../../domain/todo/todo-status.value-object";
import type { TodoPage } from "../todo.dto";

/** Wire schema used by the RPC port; `partial()` lets callers omit fields. */
export const listTodosInput = z.object({
  status: todoStatusSchema.optional(),
  limit: z.number().int().min(1).max(100).default(50),
  cursor: cursorInputSchema.optional(),
});

/** Parsed query payload: optional status is a value object and the cursor is its decoded ordering tuple. */
export const listTodosQuery = listTodosInput.transform((input, ctx) => {
  let cursor: Cursor | undefined;
  if (input.cursor !== undefined) {
    cursor = decodeCursor(input.cursor);
    if (cursor === undefined) {
      ctx.addIssue({ code: "custom", path: ["cursor"], message: "Invalid cursor" });
      return z.NEVER;
    }
  }
  return {
    ...(input.status === undefined ? {} : { status: TodoStatus.rehydrate(input.status) }),
    limit: input.limit,
    ...(cursor === undefined ? {} : { cursor }),
  };
});

/** Lists todos newest-first by `(created_at, id)` as a keyset page, optionally filtered by status. */
export const ListTodosQuery = defineQuery("todo.list", listTodosQuery, { permissions: { todo: ["read"] } }).returns<
  Result<TodoPage, never>
>();
export type ListTodosQuery = RequestPayload<typeof ListTodosQuery>;

@singleton()
export class ListTodosQueryHandler implements RequestHandler<typeof ListTodosQuery> {
  constructor(@injectTodoReader() private readonly todos: TodoReader) {}

  async execute(query: ListTodosQuery): Promise<Result<TodoPage, never>> {
    const page = await this.todos.list({
      ...(query.status === undefined ? {} : { status: query.status.value }),
      limit: query.limit,
      ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    });
    return Result.ok(page);
  }
}
