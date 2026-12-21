import { os } from "@orpc/server";
import type { ResponseHeadersPluginContext } from "@orpc/server/plugins";

import { requirePrincipal } from "../auth/authorization";
import type { CallContext } from "../context";
import type { PublicErrorCatalog } from "../errors/public-error-catalog";
import { handleRpcErrors, reportRpcResult } from "./errors";

export type RpcProcedureMeta = {
  readonly type?: "query" | "mutation";
  /** Opt out of the transport-level sign-in check (sign-in, sign-up, me, ping). Permissions live on the use case. */
  readonly public?: boolean;
};

/** Explicit per-request context passed to every oRPC procedure; no ambient globals or DI container. */
export type RpcContext = ResponseHeadersPluginContext & {
  readonly callContext: CallContext;
  readonly publicErrors: PublicErrorCatalog;
};

/** Authenticated by default: without `public: true`, anonymous callers get 401 before the handler runs. */
const rpc = os
  .$context<RpcContext>()
  .$meta<RpcProcedureMeta>({ type: "query" })
  .use(({ context, next }) => handleRpcErrors(context.publicErrors, async () => next()))
  .use(({ context, next, procedure }) => {
    const meta = procedure["~orpc"].meta;
    if (!meta.public) reportRpcResult(requirePrincipal(context.callContext));
    return next();
  });

export const rpcQuery = rpc.route({ method: "GET" });
export const rpcMutation = rpc.route({ method: "POST" }).meta({
  type: "mutation",
});
