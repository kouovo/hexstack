import type { AuthorizationPolicy } from "@app/common/auth";
import { createCommand, createQuery, type AnyUseCase, type RunInTx } from "@app/common/cqrs";

import type { TodoReader, TodoStore } from "./ports";
import {
  archiveTodoSchema,
  completeTodoSchema,
  createTodoSchema,
  listTodosSchema,
  makeArchiveTodo,
  makeCompleteTodo,
  makeCreateTodo,
  makeListTodos,
} from "./use-cases";

export type TodoAppDeps = {
  readonly todoStore: TodoStore;
  readonly todoReader: TodoReader;
  readonly runInTx: RunInTx;
  readonly authPolicy: AuthorizationPolicy;
  readonly now?: () => Date;
};

/** Composes all todo use cases with declared permissions and input parsing. */
export function createTodoApp(deps: TodoAppDeps) {
  const commandDeps = {
    todoStore: deps.todoStore,
    runInTx: deps.runInTx,
    now: deps.now ?? (() => new Date()),
  };

  const create = createCommand({
    name: "todo.create",
    auth: { permissions: { todo: ["create"] } },
    policy: deps.authPolicy,
    schema: createTodoSchema,
    handler: (_ctx, input) => makeCreateTodo(commandDeps)(input),
  });

  const complete = createCommand({
    name: "todo.complete",
    auth: { permissions: { todo: ["complete"] } },
    policy: deps.authPolicy,
    schema: completeTodoSchema,
    handler: (_ctx, input) => makeCompleteTodo(commandDeps)(input),
  });

  const archive = createCommand({
    name: "todo.archive",
    auth: { permissions: { todo: ["archive"] } },
    policy: deps.authPolicy,
    schema: archiveTodoSchema,
    handler: (_ctx, input) => makeArchiveTodo(commandDeps)(input),
  });

  const list = createQuery({
    name: "todo.list",
    auth: { permissions: { todo: ["read"] } },
    policy: deps.authPolicy,
    schema: listTodosSchema,
    handler: (_ctx, input) => makeListTodos({ todoReader: deps.todoReader })(input),
  });

  const useCases: readonly AnyUseCase[] = [create, complete, archive, list];

  return { create, complete, archive, list, useCases } as const;
}

export type TodoApp = ReturnType<typeof createTodoApp>;
