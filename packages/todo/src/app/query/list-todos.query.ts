import { type CachePort, injectCache, jitteredTtlSeconds } from "@app/common/cache";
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
import { TODO_LIST_CACHE_NAMESPACE } from "../event/todo-list-cache-invalidation.handler";
import { todoListQueryKey } from "../todo-list-cache-key";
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

/** Lists todos newest-first, optionally filtered by status, with a 30s versioned cache. */
export const ListTodosQuery = defineQuery("todo.list", listTodosQuery).returns<Result<TodoDTO[], NotFoundError>>();
export type ListTodosQuery = RequestPayload<typeof ListTodosQuery>;

@singleton()
export class ListTodosQueryHandler implements RequestHandler<typeof ListTodosQuery> {
  static readonly TODO_LIST_TTL_SECONDS = 30;

  constructor(
    @injectTodoRepo() private readonly todoRepo: TodoRepository,
    @injectCache() private readonly cache: CachePort,
  ) {}

  async execute(query: ListTodosQuery): Promise<Result<TodoDTO[], NotFoundError>> {
    const queryKey = todoListQueryKey({ status: query.status?.value, limit: query.limit });
    return this.cache.getOrSetVersioned(
      TODO_LIST_CACHE_NAMESPACE,
      async () => {
        // Cache DTOs, never live entities; preserve the same spec-based read on a miss.
        const spec = specificationBuilder<TodoEntity, TodoSpecVisitor>().addValue(query.status, TodoStatusSpecification).build();
        const todos = await this.todoRepo.find(spec, { limit: query.limit });
        return Result.ok(todos.map(toTodoDTO));
      },
      jitteredTtlSeconds(ListTodosQueryHandler.TODO_LIST_TTL_SECONDS, Math.random()),
      // `lock` single-flights concurrent misses across replicas, so a version bump cannot stampede the database.
      { queryKey, lock: true, statsType: "todo-list" },
    );
  }
}
