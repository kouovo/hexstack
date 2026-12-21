import { reportRpcResult, rpcMutation, rpcQuery } from "@app/common/rpc";

import type { TodoApp } from "../app/create-todo-app";
import { archiveTodoInput, completeTodoInput, createTodoInput, listTodosInput } from "../app/use-cases";

/** Inbound oRPC port for the todo context; closes over the typed TodoApp instead of a DI container. */
export function createTodoRouter(app: TodoApp) {
  return {
    create: rpcMutation
      .input(createTodoInput)
      .handler(async ({ input, context }) => reportRpcResult(await app.create(context.callContext, input))),

    complete: rpcMutation
      .input(completeTodoInput)
      .handler(async ({ input, context }) => reportRpcResult(await app.complete(context.callContext, input))),

    archive: rpcMutation
      .input(archiveTodoInput)
      .handler(async ({ input, context }) => reportRpcResult(await app.archive(context.callContext, input))),

    list: rpcQuery
      .input(listTodosInput.partial().optional())
      .handler(async ({ input, context }) => reportRpcResult(await app.list(context.callContext, input ?? {}))),
  };
}

export type TodoRouter = ReturnType<typeof createTodoRouter>;
