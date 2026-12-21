import { os } from "@orpc/server";
import type { ResponseHeadersPluginContext } from "@orpc/server/plugins";

import { currentPrincipal } from "../auth/authorization";
import { handleRpcErrors, reportRpcResult } from "./errors";

export type RpcProcedureMeta = {
  type?: "query" | "mutation";
  /** Opt out of the transport-level sign-in check (sign-in, sign-up, me, ping). Permissions live on the use case. */
  public?: boolean;
};

/** Authenticated by default: without `public: true`, anonymous callers get 401 before the handler runs. */
const rpc = os
  .$context<ResponseHeadersPluginContext>()
  .$meta<RpcProcedureMeta>({ type: "query" })
  .use(({ next }) => handleRpcErrors(async () => next()))
  .use(({ next, procedure }) => {
    const meta = procedure["~orpc"].meta;
    if (!meta.public) reportRpcResult(currentPrincipal());
    return next();
  });

export const rpcQuery = rpc.route({ method: "GET" });
export const rpcMutation = rpc.route({ method: "POST" }).meta({
  type: "mutation",
});
