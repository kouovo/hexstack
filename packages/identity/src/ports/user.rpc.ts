import { reportRpcResult, rpcMutation, rpcQuery } from "@app/common/rpc";

import type { IdentityApp } from "../app/create-identity-app";
import { assignRoleInput, listUsersInput } from "../app/use-cases";

/** Inbound oRPC port for user administration; closes over the typed IdentityApp. */
export function createUserRouter(app: IdentityApp) {
  return {
    list: rpcQuery
      .input(listUsersInput.partial().optional())
      .handler(async ({ input, context }) => reportRpcResult(await app.listUsers(context.callContext, input ?? {}))),

    assignRole: rpcMutation
      .input(assignRoleInput)
      .handler(async ({ input, context }) => reportRpcResult(await app.assignRole(context.callContext, input))),
  };
}

export type UserRouter = ReturnType<typeof createUserRouter>;
