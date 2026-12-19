import type { AuthorizationPolicy, Permissions } from "@app/common/auth";

import { roleHasPermissions, roleSchema } from "../domain/rbac/permissions";

/** Answers common's authorization port from the identity context's role → permission table. */
export class RoleAuthorizationPolicy implements AuthorizationPolicy {
  /** Parses the raw role string carried by the principal; unknown roles grant nothing (S1 boundary). */
  roleHasPermissions(role: string, required: Permissions): boolean {
    const parsed = roleSchema.safeParse(role);
    return parsed.success && roleHasPermissions(parsed.data, required);
  }
}
