import type { PermissionDeclaration } from "@app/common/auth";

/** The todo context's own resource, actions and role grants. */
export const todoPermissionDeclaration = {
  statements: {
    todo: ["create", "read", "complete", "archive"],
  },
  grants: {
    admin: {
      todo: ["create", "read", "complete", "archive"],
    },
    member: {
      todo: ["create", "read", "complete"],
    },
    viewer: {
      todo: ["read"],
    },
  },
} as const satisfies PermissionDeclaration;
