import { createCallContext, type CallContext } from "@app/common/context";
import { generateId } from "@app/common/ddd";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";

const REQUEST_ID_HEADER = "x-request-id";

/**
 * Socket address of the client. Behind a reverse proxy this is the proxy: derive it from the proxy's
 * trusted header instead (never trust X-Forwarded-For from the open internet).
 */
function clientAddress(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined; // not running on @hono/node-server (e.g. app.request in tests)
  }
}

export type AppEnv = {
  Variables: {
    callContext: CallContext;
  };
};

/** Attaches an immutable CallContext to Hono's per-request variables; echoes `x-request-id` or generates one. */
export const requestContext = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    const requestId = c.req.header(REQUEST_ID_HEADER) ?? generateId("req");
    c.header(REQUEST_ID_HEADER, requestId);
    c.set("callContext", createCallContext({ requestId, clientAddress: clientAddress(c) }));
    await next();
  });
