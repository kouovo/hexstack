import type { MediatorMiddleware } from "@millstream/cqrs/mediator";
import { Result } from "better-result";

import { authorize } from "../auth";
import { ForbiddenError } from "../errors/common.errors";
import { requestAuthOf } from "./definition";

/** Enforces each use case's declared auth in the application layer, before its handler runs. */
export const authorizationMiddleware: MediatorMiddleware = async (ctx, next) => {
  const auth = requestAuthOf(ctx.definition);
  if (!auth) throw new ForbiddenError("This operation has no declared permissions");
  if ("public" in auth) return next();
  const principal = authorize(auth.permissions);
  if (Result.isError(principal)) throw principal.error;
  return next();
};
