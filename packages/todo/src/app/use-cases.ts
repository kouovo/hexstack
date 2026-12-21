import type { RunInTx } from "@app/common/cqrs";
import { type Cursor, cursorInputSchema, decodeCursor } from "@app/common/pagination";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { archiveTodo, completeTodo, createTodo, type Todo, type TodoWithEvents } from "../domain/todo/todo";
import { asTodoId, todoIdSchema, type TodoId } from "../domain/todo/todo-id";
import { todoStatusSchema } from "../domain/todo/todo-status";
import { asTodoTitle, todoTitleSchema } from "../domain/todo/todo-title";
import {
  TodoModifiedConcurrentlyError,
  TodoNotFoundError,
  type ChangeTodoStatusError,
  type TodoTransitionNotAllowedError,
} from "../domain/todo/todo.errors";
import { projectTodoIntegrationEvents } from "../ports/integration-events";
import type { TodoReader, TodoStore } from "./ports";
import type { TodoDTO, TodoPage } from "./todo.dto";
import { toTodoDTO } from "./todo.mapper";

// --- Wire & parsed schemas ---

export const createTodoInput = z.object({
  title: todoTitleSchema,
});

export const createTodoSchema = createTodoInput.transform((input) => ({
  title: asTodoTitle(input.title),
}));

export const completeTodoInput = z.object({
  todoId: todoIdSchema,
});

export const completeTodoSchema = completeTodoInput.transform((input) => ({
  todoId: asTodoId(input.todoId),
}));

export const archiveTodoInput = z.object({
  todoId: todoIdSchema,
});

export const archiveTodoSchema = archiveTodoInput.transform((input) => ({
  todoId: asTodoId(input.todoId),
}));

export const listTodosInput = z.object({
  status: todoStatusSchema.optional(),
  limit: z.number().int().min(1).max(100).default(50),
  cursor: cursorInputSchema.optional(),
});

export const listTodosSchema = listTodosInput.transform((input, ctx) => {
  let cursor: Cursor | undefined;
  if (input.cursor !== undefined) {
    cursor = decodeCursor(input.cursor);
    if (cursor === undefined) {
      ctx.addIssue({ code: "custom", path: ["cursor"], message: "Invalid cursor" });
      return z.NEVER;
    }
  }
  return {
    ...(input.status === undefined ? {} : { status: input.status }),
    limit: input.limit,
    ...(cursor === undefined ? {} : { cursor }),
  };
});

// --- Use-case factories (Read -> Decide -> Do) ---

export type TodoCommandDeps = {
  readonly todoStore: TodoStore;
  readonly runInTx: RunInTx;
  readonly now: () => Date;
};

export function makeCreateTodo(deps: TodoCommandDeps) {
  return async (input: z.output<typeof createTodoSchema>): Promise<Result<TodoDTO, never>> => {
    const { todo, events } = createTodo(input.title, { at: deps.now() });
    const saved = await deps.runInTx(async (tx) => {
      await deps.todoStore.insert(tx, todo);
      return Result.ok({ value: todo, domainEvents: events });
    });
    return saved.map(toTodoDTO);
  };
}

type TodoTransition = (todo: Todo, at: Date) => Result<TodoWithEvents, TodoTransitionNotAllowedError>;

function makeTransitionTodo(deps: TodoCommandDeps, transition: TodoTransition) {
  return async (todoId: TodoId): Promise<Result<TodoDTO, ChangeTodoStatusError>> => {
    const changed = await deps.runInTx<Todo, ChangeTodoStatusError>(async (tx) => {
      const current = await deps.todoStore.findById(tx, todoId);
      if (!current) return Result.err(new TodoNotFoundError({ todoId }));

      const expectedStatus = current.status;
      const decided = transition(current, deps.now());
      if (Result.isError(decided)) return Result.err(decided.error);

      // Two concurrent requests may both pass the guard; only one conditional UPDATE wins,
      // so the event reaches the outbox exactly once.
      const updated = await deps.todoStore.updateIfStatus(tx, decided.value.todo, expectedStatus);
      if (!updated) {
        return Result.err(new TodoModifiedConcurrentlyError({ todoId, expectedStatus }));
      }
      return Result.ok({
        value: decided.value.todo,
        domainEvents: decided.value.events,
        integrationEvents: projectTodoIntegrationEvents(decided.value.events),
      });
    });
    return changed.map(toTodoDTO);
  };
}

export const makeCompleteTodo = (deps: TodoCommandDeps) => {
  const transition = makeTransitionTodo(deps, completeTodo);
  return (input: z.output<typeof completeTodoSchema>) => transition(input.todoId);
};

export const makeArchiveTodo = (deps: TodoCommandDeps) => {
  const transition = makeTransitionTodo(deps, archiveTodo);
  return (input: z.output<typeof archiveTodoSchema>) => transition(input.todoId);
};

export function makeListTodos(deps: { readonly todoReader: TodoReader }) {
  return async (input: z.output<typeof listTodosSchema>): Promise<Result<TodoPage, never>> => {
    const page = await deps.todoReader.list({
      ...(input.status === undefined ? {} : { status: input.status }),
      limit: input.limit,
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    });
    return Result.ok(page);
  };
}
