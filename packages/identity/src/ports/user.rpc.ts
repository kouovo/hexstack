import { MEDIATOR, type Mediator } from "@app/common/cqrs";
import { container } from "@app/common/di";
import { reportRpcResult, rpcMutation, rpcQuery } from "@app/common/rpc";

import { AssignRoleCommand, assignRoleInput } from "../app/command/assign-role.command";
import { ListUsersQuery, listUsersInput } from "../app/query/list-users.query";

const mediator = () => container.resolve<Mediator>(MEDIATOR);

const list = rpcQuery
  .meta({ permissions: { user: ["list"] } })
  .input(listUsersInput.partial().optional())
  .handler(async ({ input }) => reportRpcResult(await mediator().query(ListUsersQuery, input ?? {})));

const assignRole = rpcMutation
  .meta({ permissions: { user: ["assignRole"] } })
  .input(assignRoleInput)
  .handler(async ({ input }) => reportRpcResult(await mediator().execute(AssignRoleCommand, input)));

export const userRouter = { list, assignRole };
