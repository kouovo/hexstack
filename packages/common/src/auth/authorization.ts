import { Result } from "better-result";

import type { CallContext, RequestPrincipal } from "../context/request-context";
import { ForbiddenError, UnauthorizedError } from "../errors/common.errors";

/** Resource -> actions, e.g. `{ todo: ["create"] }`. Each bounded context names its own resources. */
export type Permissions = { readonly [resource: string]: readonly string[] | undefined };

/** What one bounded context declares about its own resources; bootstrap composes the catalog and policy. */
export type PermissionDeclaration = {
  /** Role names known to the system (identity declares them; other contexts leave this empty). */
  readonly roles?: readonly string[];
  /** Resource -> every action that exists in this context. */
  readonly statements: Permissions;
  /** Role -> permissions granted on this context's resources; must be a subset of `statements`. */
  readonly grants?: Readonly<Record<string, Permissions>>;
};

/** Decides whether a role grants a set of permissions. */
export interface AuthorizationPolicy {
  roleHasPermissions(role: string, required: Permissions): boolean;
  /** Every permission a role grants across all contexts, e.g. for `auth.me`. */
  effectivePermissions(role: string): Permissions;
}

export type AuthorizationError = UnauthorizedError | ForbiddenError;

/** Returns the signed-in caller from `ctx`, or Err(UnauthorizedError) when anonymous. */
export function requirePrincipal(ctx: CallContext): Result<RequestPrincipal, UnauthorizedError> {
  return ctx.principal ? Result.ok(ctx.principal) : Result.err(new UnauthorizedError("Sign in required"));
}

/** Requires a signed-in caller whose role grants every permission in `required`. An undeclared requirement denies. */
export function authorize(
  policy: AuthorizationPolicy,
  ctx: CallContext,
  required: Permissions | undefined,
): Result<RequestPrincipal, AuthorizationError> {
  const principal = requirePrincipal(ctx);
  if (Result.isError(principal)) return principal;
  if (required === undefined) return Result.err(new ForbiddenError("This operation has no declared permissions"));
  const allowed = policy.roleHasPermissions(principal.value.role, required);
  return allowed ? principal : Result.err(new ForbiddenError("You do not have permission to do this"));
}
