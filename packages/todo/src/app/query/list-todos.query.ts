import { defineQuery, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { singleton } from "@app/common/di";
import type { NotFoundError } from "@app/common/errors";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type TodoReader, injectTodoReader } from "../../adapters/todo.reader";
import { TodoStatus, todoStatusSchema } from "../../domain/todo/todo-status.value-object";
import type { TodoDTO } from "../todo.dto";

/** Wire schema used by the RPC port; `partial()` lets callers omit fields. */
export const listTodosInput = z.object({
  status: todoStatusSchema.optional(),
  limit: z.number().int().min(1).max(100).default(50),
});

/** Parsed query payload: the optional status is a value object when present. */
export const listTodosQuery = listTodosInput.transform((input) => ({
  ...(input.status === undefined ? {} : { status: TodoStatus.rehydrate(input.status) }),
  limit: input.limit,
}));

/** Lists todos newest-first, optionally filtered by status. */
export const ListTodosQuery = defineQuery("todo.list", listTodosQuery, { permissions: { todo: ["read"] } }).returns<
  Result<TodoDTO[], NotFoundError>
>();
export type ListTodosQuery = RequestPayload<typeof ListTodosQuery>;

@singleton()
export class ListTodosQueryHandler implements RequestHandler<typeof ListTodosQuery> {
  constructor(@injectTodoReader() private readonly todos: TodoReader) {}

  async execute(query: ListTodosQuery): Promise<Result<TodoDTO[], NotFoundError>> {
    const result = await this.todos.list({
      ...(query.status === undefined ? {} : { status: query.status.value }),
      limit: query.limit,
    });
    return Result.ok(result);
  }
}
