import { type ApplicationTransactionPort, injectApplicationTransaction } from "@app/common/cqrs";
import { defineCommand, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { singleton } from "@app/common/di";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type TodoRepository, injectTodoRepo } from "../../adapters/todo.repository";
import { TodoId, todoIdSchema } from "../../domain/todo/todo-id.value-object";
import type { ChangeTodoStatusError } from "../../domain/todo/todo.errors";
import type { TodoDTO } from "../todo.dto";
import { toTodoDTO } from "../todo.mapper";
import { transitionTodo } from "../transition-todo";

/** Wire schema used by the RPC port. */
export const completeTodoInput = z.object({
  todoId: todoIdSchema,
});

/** Parsed command payload: the id value object comes straight from the input schema. */
export const completeTodoCommand = completeTodoInput.transform((input) => ({
  todoId: TodoId.rehydrate(input.todoId),
}));

/** Marks an open todo completed and records the completion event. */
export const CompleteTodoCommand = defineCommand("todo.complete", completeTodoCommand, { permissions: { todo: ["complete"] } }).returns<
  Result<TodoDTO, ChangeTodoStatusError>
>();
export type CompleteTodoCommand = RequestPayload<typeof CompleteTodoCommand>;

@singleton()
export class CompleteTodoCommandHandler implements RequestHandler<typeof CompleteTodoCommand> {
  constructor(
    @injectTodoRepo() private readonly todoRepo: TodoRepository,
    @injectApplicationTransaction() private readonly transaction: ApplicationTransactionPort,
  ) {}

  async execute(command: CompleteTodoCommand): Promise<Result<TodoDTO, ChangeTodoStatusError>> {
    const changed = await transitionTodo(this.todoRepo, this.transaction, command.todoId, (todo) => todo.complete());
    return changed.map(toTodoDTO);
  }
}
