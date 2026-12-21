import { defineQuery, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { specificationBuilder } from "@app/common/ddd";
import { singleton } from "@app/common/di";
import type { NotFoundError } from "@app/common/errors";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type TodoRepository, injectTodoRepo } from "../../adapters/todo.repository";
import { TodoStatusSpecification } from "../../domain/todo/specs/todo-status.specification";
import { TodoStatus, todoStatusSchema } from "../../domain/todo/todo-status.value-object";
import type { TodoEntity } from "../../domain/todo/todo.entity";
import type { TodoSpecVisitor } from "../../domain/todo/todo.type";
import type { TodoDTO } from "../todo.dto";
import { toTodoDTO } from "../todo.mapper";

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
export const ListTodosQuery = defineQuery("todo.list", listTodosQuery).returns<Result<TodoDTO[], NotFoundError>>();
export type ListTodosQuery = RequestPayload<typeof ListTodosQuery>;

@singleton()
export class ListTodosQueryHandler implements RequestHandler<typeof ListTodosQuery> {
  constructor(@injectTodoRepo() private readonly todoRepo: TodoRepository) {}

  async execute(query: ListTodosQuery): Promise<Result<TodoDTO[], NotFoundError>> {
    const spec = specificationBuilder<TodoEntity, TodoSpecVisitor>().addValue(query.status, TodoStatusSpecification).build();
    const todos = await this.todoRepo.find(spec, { limit: query.limit });
    return Result.ok(todos.map(toTodoDTO));
  }
}
