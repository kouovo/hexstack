import type { AppRouter } from "@app/api-contract";
import type { CallContext } from "@app/common/context";
import type { PublicErrorCatalog } from "@app/common/errors";
import { createRpcServer } from "@app/common/rpc";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";

export type RpcMiddlewareOptions = {
  readonly prefix: `/${string}`;
  readonly router: AppRouter;
  readonly publicErrors: PublicErrorCatalog;
  readonly getCallContext: (c: Context) => CallContext;
};

/** Mounts the oRPC router with explicit per-request CallContext and PublicErrorCatalog. Unmatched paths fall through to Hono's 404. */
export function rpc({ prefix, router, publicErrors, getCallContext }: RpcMiddlewareOptions) {
  const server = createRpcServer(router);
  return createMiddleware(async (c, next) => {
    const { matched, response } = await server.handle(c.req.raw, {
      prefix,
      context: { callContext: getCallContext(c), publicErrors },
    });
    if (matched) return c.newResponse(response.body, response);
    await next();
  });
}
