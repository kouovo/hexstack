import { Result } from "better-result";

import { RequestContext, type RequestPrincipal } from "../context/request-context";
import { container, inject } from "../di";
import { ForbiddenError, UnauthorizedError } from "../errors/common.errors";

/** Resource → actions, e.g. `{ todo: ["create"] }`. Each bounded context names its own resources. */
export type Permissions = { readonly [resource: string]: readonly string[] | undefined };

/** What one bounded context declares about its own resources; bootstrap composes the catalog and policy. */
export type PermissionDeclaration = {
  /** Role names known to the system (identity declares them; other contexts leave this empty). */
  readonly roles?: readonly string[];
  /** Resource → every action that exists in this context. */
  readonly statements: Permissions;
  /** Role → permissions granted on this context's resources; must be a subset of `statements`. */
  readonly grants?: Readonly<Record<string, Permissions>>;
};

/** Decides whether a role grants a set of permissions. */
export interface AuthorizationPolicy {
  roleHasPermissions(role: string, required: Permissions): boolean;
  /** Every permission a role grants across all contexts, e.g. for `auth.me`. */
  effectivePermissions(role: string): Permissions;
}

export const AUTHORIZATION_POLICY = Symbol.for("AUTHORIZATION_POLICY");
export const injectAuthorizationPolicy = () => inject(AUTHORIZATION_POLICY);

export type AuthorizationError = UnauthorizedError | ForbiddenError;

function resolvePrincipal(): Result<RequestPrincipal, UnauthorizedError> {
  const principal = container.resolve(RequestContext).getPrincipal();
  return principal ? Result.ok(principal) : Result.err(new UnauthorizedError("Sign in required"));
}

/** The signed-in caller of the current request; Err when the request is anonymous. */
export function currentPrincipal(): Result<RequestPrincipal, UnauthorizedError> {
  return resolvePrincipal();
}

/** Requires a signed-in caller whose role grants every permission in `required`. An undeclared requirement denies. */
export function authorize(required: Permissions | undefined): Result<RequestPrincipal, AuthorizationError> {
  const principal = resolvePrincipal();
  if (Result.isError(principal)) return principal;
  if (required === undefined) return Result.err(new ForbiddenError("This operation has no declared permissions"));
  const allowed = container.resolve<AuthorizationPolicy>(AUTHORIZATION_POLICY).roleHasPermissions(principal.value.role, required);
  return allowed ? principal : Result.err(new ForbiddenError("You do not have permission to do this"));
}
