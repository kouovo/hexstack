import { MEDIATOR, type Mediator } from "@app/common/cqrs";
import { container } from "@app/common/di";
import { reportRpcResult, rpcMutation, rpcQuery } from "@app/common/rpc";

import { ArchiveTodoCommand, archiveTodoInput } from "../app/command/archive-todo.command";
import { CompleteTodoCommand, completeTodoInput } from "../app/command/complete-todo.command";
import { CreateTodoCommand, createTodoInput } from "../app/command/create-todo.command";
import { ListTodosQuery, listTodosInput } from "../app/query/list-todos.query";

const mediator = () => container.resolve<Mediator>(MEDIATOR);

const create = rpcMutation
  .input(createTodoInput)
  .handler(async ({ input }) => reportRpcResult(await mediator().execute(CreateTodoCommand, input)));

const complete = rpcMutation
  .input(completeTodoInput)
  .handler(async ({ input }) => reportRpcResult(await mediator().execute(CompleteTodoCommand, input)));

const archive = rpcMutation
  .input(archiveTodoInput)
  .handler(async ({ input }) => reportRpcResult(await mediator().execute(ArchiveTodoCommand, input)));

const list = rpcQuery
  .input(listTodosInput.partial().optional())
  .handler(async ({ input }) => reportRpcResult(await mediator().query(ListTodosQuery, input ?? {})));

export const todoRouter = { create, complete, archive, list };
