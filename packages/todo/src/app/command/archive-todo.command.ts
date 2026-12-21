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
export const archiveTodoInput = z.object({
  todoId: todoIdSchema,
});

/** Parsed command payload: the id value object comes straight from the input schema. */
export const archiveTodoCommand = archiveTodoInput.transform((input) => ({
  todoId: TodoId.rehydrate(input.todoId),
}));

/** Archives a todo (admin permission); records the previous status on the event. */
export const ArchiveTodoCommand = defineCommand("todo.archive", archiveTodoCommand, { permissions: { todo: ["archive"] } }).returns<
  Result<TodoDTO, ChangeTodoStatusError>
>();
export type ArchiveTodoCommand = RequestPayload<typeof ArchiveTodoCommand>;

@singleton()
export class ArchiveTodoCommandHandler implements RequestHandler<typeof ArchiveTodoCommand> {
  constructor(
    @injectTodoRepo() private readonly todoRepo: TodoRepository,
    @injectApplicationTransaction() private readonly transaction: ApplicationTransactionPort,
  ) {}

  async execute(command: ArchiveTodoCommand): Promise<Result<TodoDTO, ChangeTodoStatusError>> {
    const changed = await transitionTodo(this.todoRepo, this.transaction, command.todoId, (todo) => todo.archive());
    return changed.map(toTodoDTO);
  }
}
