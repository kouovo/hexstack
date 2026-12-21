import type { AuthorizationPolicy, PermissionDeclaration, Permissions } from "./authorization";

function assertDeclared(statements: Permissions, required: Permissions, label: string): void {
  for (const [resource, actions] of Object.entries(required)) {
    const allowed = statements[resource];
    if (!allowed) throw new Error(`${label}: unknown permission resource "${resource}"`);
    for (const action of actions ?? []) {
      if (!allowed.includes(action)) throw new Error(`${label}: unknown permission action "${resource}:${action}"`);
    }
  }
}

/** Merges every context's declarations into one policy; invalid declarations fail at startup. */
export function composeAuthorizationPolicy(declarations: readonly PermissionDeclaration[]): AuthorizationPolicy {
  const declaredRoles = new Set<string>();
  const grantRoles = new Set<string>();
  const statements: Record<string, readonly string[]> = {};
  const grants: Record<string, Record<string, string[]>> = {};

  for (const [index, declaration] of declarations.entries()) {
    for (const role of declaration.roles ?? []) declaredRoles.add(role);
    for (const [resource, actions] of Object.entries(declaration.statements)) {
      if (Object.hasOwn(statements, resource)) throw new Error(`Permission resource declared more than once: "${resource}"`);
      statements[resource] = [...(actions ?? [])];
    }
    for (const [role, permissions] of Object.entries(declaration.grants ?? {})) {
      assertDeclared(declaration.statements, permissions, `permission declaration ${index}`);
      const roleGrants = (grants[role] ??= {});
      for (const [resource, actions] of Object.entries(permissions)) {
        if (Object.hasOwn(roleGrants, resource)) throw new Error(`Role "${role}" grants resource "${resource}" more than once`);
        roleGrants[resource] = [...(actions ?? [])];
      }
      grantRoles.add(role);
    }
  }

  const knownRoles = declaredRoles.size > 0 ? declaredRoles : grantRoles;
  for (const role of grantRoles) {
    if (!knownRoles.has(role)) throw new Error(`Permission grant references unknown role "${role}"`);
  }

  return {
    roleHasPermissions(role, required) {
      if (!knownRoles.has(role)) return false;
      const granted = grants[role] ?? {};
      return Object.entries(required).every(([resource, actions]) => {
        if (!Object.hasOwn(statements, resource)) return false;
        const allowed = granted[resource] ?? [];
        return (actions ?? []).every((action) => allowed.includes(action));
      });
    },
    effectivePermissions(role) {
      if (!knownRoles.has(role)) return {};
      const granted = grants[role] ?? {};
      return Object.fromEntries(Object.entries(granted).map(([resource, actions]) => [resource, [...actions]]));
    },
  };
}
