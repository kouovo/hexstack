import { type ApplicationTransactionPort, injectApplicationTransaction } from "@app/common/cqrs";
import { defineCommand, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { singleton } from "@app/common/di";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type TodoRepository, injectTodoRepo } from "../../adapters/todo.repository";
import { TodoTitle, todoTitleSchema } from "../../domain/todo/todo-title.value-object";
import { TodoEntity } from "../../domain/todo/todo.entity";
import type { TodoDTO } from "../todo.dto";
import { toTodoDTO } from "../todo.mapper";

/** Wire schema used by the RPC port. */
export const createTodoInput = z.object({
  title: todoTitleSchema,
});

/** Parsed command payload: the title value object comes straight from the input schema. */
export const createTodoCommand = createTodoInput.transform((input) => ({
  title: TodoTitle.rehydrate(input.title),
}));

/** Creates a new open todo. */
export const CreateTodoCommand = defineCommand("todo.create", createTodoCommand, { permissions: { todo: ["create"] } }).returns<
  Result<TodoDTO, never>
>();
export type CreateTodoCommand = RequestPayload<typeof CreateTodoCommand>;

@singleton()
export class CreateTodoCommandHandler implements RequestHandler<typeof CreateTodoCommand> {
  constructor(
    @injectTodoRepo() private readonly todoRepo: TodoRepository,
    @injectApplicationTransaction() private readonly transaction: ApplicationTransactionPort,
  ) {}

  async execute(command: CreateTodoCommand): Promise<Result<TodoDTO, never>> {
    const todo = TodoEntity.create(command.title);

    const result = await this.transaction.run(async () => {
      await this.todoRepo.insert(todo);
      return Result.ok(todo);
    });

    return result.map(toTodoDTO);
  }
}
