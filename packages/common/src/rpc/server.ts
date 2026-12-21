import type { AnyRouter, Meta } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { ResponseHeadersPlugin, StrictGetMethodPlugin } from "@orpc/server/plugins";

import { createLogger } from "../logger";
import type { RpcContext, RpcProcedureMeta } from "./procedure";

export type RpcHandleOptions = {
  readonly prefix?: `/${string}`;
  readonly context: Omit<RpcContext, "resHeaders">;
};

interface RpcRouter {
  [key: string]: RpcRouter | RpcProcedure | undefined;
}

type RpcProcedure = {
  "~orpc": {
    meta: Meta;
  };
};

const defaultPrefix = "/rpc" satisfies `/${string}`;

const isRpcProcedure = (value: unknown): value is RpcProcedure =>
  typeof value === "object" && value !== null && "~orpc" in value && typeof value["~orpc"] === "object" && value["~orpc"] !== null;

const stripPrefix = (pathname: string, prefix: `/${string}`): string => {
  const normalizedPrefix = prefix.replace(/\/$/, "");
  if (pathname === normalizedPrefix) return "";
  if (pathname.startsWith(`${normalizedPrefix}/`)) return pathname.slice(normalizedPrefix.length);
  return pathname;
};

const getPathSegments = (pathname: string, prefix: `/${string}`): string[] =>
  stripPrefix(pathname, prefix)
    .replace(/^\/|\/$/g, "")
    .split("/")
    .filter(Boolean)
    .map((segment) => decodeURIComponent(segment));

function lookupProcedureMeta(router: AnyRouter, request: Request, prefix: `/${string}`): RpcProcedureMeta | undefined {
  const segments = getPathSegments(new URL(request.url).pathname, prefix);
  let current: RpcRouter | RpcProcedure = router as unknown as RpcRouter;
  for (const segment of segments) {
    if (isRpcProcedure(current) || !(segment in current)) return undefined;
    const nextNode: RpcRouter | RpcProcedure | undefined = current[segment];
    if (!nextNode) return undefined;
    current = nextNode;
  }
  return isRpcProcedure(current) ? (current["~orpc"].meta as RpcProcedureMeta) : undefined;
}

export interface RpcServer {
  getProcedureMeta(request: Request, options?: { readonly prefix?: `/${string}` }): RpcProcedureMeta | undefined;
  handle(request: Request, options: RpcHandleOptions): ReturnType<RPCHandler<RpcContext>["handle"]>;
}

/** Serves one composed oRPC router over fetch, logging each request with the explicit CallContext requestId. */
export function createRpcServer(router: AnyRouter): RpcServer {
  const logger = createLogger("rpc");
  const handler = new RPCHandler<RpcContext>(router, {
    // Gives procedures `context.resHeaders` (used by auth routes to set the session cookie).
    plugins: [new ResponseHeadersPlugin(), new StrictGetMethodPlugin()],
    adapterInterceptors: [
      async ({ request, next, prefix, context }) => {
        const resolvedPrefix = prefix ?? defaultPrefix;
        const meta = lookupProcedureMeta(router, request, resolvedPrefix);
        const path = getPathSegments(new URL(request.url).pathname, resolvedPrefix).join(".") || "/";
        const type = meta?.type ?? "query";
        const requestId = context?.callContext?.requestId ?? request.headers.get("x-request-id") ?? undefined;
        const startedAt = performance.now();

        try {
          const result = await next();
          if (result.matched) {
            logger.info(
              { requestId, path, type, status: result.response.status, responseTime: Math.round(performance.now() - startedAt) },
              `orpc.${type}: ${path}`,
            );
          }
          return result;
        } catch (error) {
          logger.error(
            { err: error, requestId, path, type, responseTime: Math.round(performance.now() - startedAt) },
            `orpc.${type} error: ${path}`,
          );
          throw error;
        }
      },
    ],
  });

  return {
    getProcedureMeta: (request, options = {}) => lookupProcedureMeta(router, request, options.prefix ?? defaultPrefix),
    handle: (request, options) => handler.handle(request, options),
  };
}
