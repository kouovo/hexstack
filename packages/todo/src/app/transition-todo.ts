import type { ApplicationTransactionPort } from "@app/common/cqrs";
import { Result } from "better-result";

import type { TodoRepository } from "../adapters/todo.repository";
import { TodoIdSpecification } from "../domain/todo/specs/todo-id.specification";
import type { TodoId } from "../domain/todo/todo-id.value-object";
import type { TodoEntity } from "../domain/todo/todo.entity";
import {
  TodoModifiedConcurrentlyError,
  TodoNotFoundError,
  type ChangeTodoStatusError,
  type TodoTransitionNotAllowedError,
} from "../domain/todo/todo.errors";

/**
 * Loads the todo, applies `transition`, and saves it with the status guard in one transaction.
 * Returns Err(TodoNotFoundError) when no todo has `todoId`, Err(TodoTransitionNotAllowedError) when the entity
 * rejects the transition, and Err(TodoModifiedConcurrentlyError) when another writer changed the status first.
 */
export async function transitionTodo(
  todoRepo: TodoRepository,
  transaction: ApplicationTransactionPort,
  todoId: TodoId,
  transition: (todo: TodoEntity) => Result<void, TodoTransitionNotAllowedError>,
): Promise<Result<TodoEntity, ChangeTodoStatusError>> {
  return transaction.run(async () => {
    const todo = await todoRepo.findOne(new TodoIdSpecification(todoId));
    if (!todo) return Result.err(new TodoNotFoundError({ todoId: todoId.value }));

    const expectedStatus = todo.status.value;
    const transitioned = transition(todo);
    if (Result.isError(transitioned)) return Result.err(transitioned.error);

    // Two concurrent requests may both pass the guard; only one conditional UPDATE wins,
    // so the event reaches the outbox exactly once.
    if (!(await todoRepo.updateIfStatus(todo, expectedStatus))) {
      return Result.err(new TodoModifiedConcurrentlyError({ todoId: todoId.value, expectedStatus }));
    }
    return Result.ok(todo);
  });
}
