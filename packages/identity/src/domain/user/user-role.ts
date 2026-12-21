import { Result } from "better-result";

import { roleSchema, type RoleValue } from "../rbac/permissions";
import { UserRoleInvalidError } from "./user.errors";

export type UserRole = RoleValue;

/** Role given to every new sign-up. Promote with the CLI (`user role`) or `user.assignRole`. */
export const DEFAULT_USER_ROLE: UserRole = "member";

export function parseUserRole(raw: string): Result<UserRole, UserRoleInvalidError> {
  const parsed = roleSchema.safeParse(raw);
  return parsed.success ? Result.ok(parsed.data) : Result.err(new UserRoleInvalidError(raw));
}
