import type { PermissionDeclaration } from "@app/common/auth";
import { z } from "@app/common/zod";

/** Role names known to the identity context; other contexts grant permissions to these roles. */
export const roles = ["admin", "member", "viewer"] as const;

export const roleSchema = z.enum(roles);
export type RoleValue = z.infer<typeof roleSchema>;

/** The identity context's own resource; every other context declares its own in its package. */
export const identityPermissionDeclaration = {
  roles,
  statements: {
    user: ["list", "assignRole"],
  },
  grants: {
    admin: {
      user: ["list", "assignRole"],
    },
  },
} as const satisfies PermissionDeclaration;
