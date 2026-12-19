import { Result } from "better-result";

import { RequestContext, type RequestPrincipal } from "../context/request-context";
import { container } from "../di";
import { ForbiddenError, UnauthorizedError } from "../errors/common.errors";

/** Resource → actions, e.g. `{ todo: ["create"] }`. Each bounded context names its own resources. */
export type Permissions = { readonly [resource: string]: readonly string[] | undefined };

/** Decides whether a role grants a set of permissions. Implemented by the identity context. */
export interface AuthorizationPolicy {
  roleHasPermissions(role: string, required: Permissions): boolean;
}

export const AUTHORIZATION_POLICY = Symbol.for("AUTHORIZATION_POLICY");

export type AuthorizationError = UnauthorizedError | ForbiddenError;

function resolvePrincipal(): Result<RequestPrincipal, UnauthorizedError> {
  const principal = container.resolve(RequestContext).getPrincipal();
  return principal ? Result.ok(principal) : Result.err(new UnauthorizedError("Sign in required"));
}

/** The signed-in caller of the current request; Err when the request is anonymous. */
export function currentPrincipal(): Result<RequestPrincipal, UnauthorizedError> {
  return resolvePrincipal();
}

/** Requires a signed-in caller whose role grants every permission in `required`. */
export function authorize(required?: Permissions): Result<RequestPrincipal, AuthorizationError> {
  const principal = resolvePrincipal();
  if (Result.isError(principal)) return principal;
  const allowed =
    !required || container.resolve<AuthorizationPolicy>(AUTHORIZATION_POLICY).roleHasPermissions(principal.value.role, required);
  return allowed ? principal : Result.err(new ForbiddenError("You do not have permission to do this"));
}
