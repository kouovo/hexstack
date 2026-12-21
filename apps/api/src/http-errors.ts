import type { PublicError, PublicErrorCatalog } from "@app/common/errors";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import { appLogger } from "./middlewares/logger";

/**
 * Hono boundary reporter: known domain errors project through the public catalog; an HTTPException below 500 keeps
 * its status; everything else is logged and reported as a generic 500 without leaking internals.
 */
export function reportHttpError(c: Context, error: unknown, publicErrors: PublicErrorCatalog): Response {
  const projected = publicErrors.projectHttp(error);
  if (projected) return c.json(projected.body, projected.status);
  if (error instanceof HTTPException && error.status < 500) {
    return c.json({ _tag: "HttpError", message: "Request failed" } satisfies PublicError, error.status);
  }
  appLogger.error({ err: error, method: c.req.method, path: c.req.path }, "request error");
  return c.json({ _tag: "InternalError", message: "Internal server error" } satisfies PublicError, 500);
}
