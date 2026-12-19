import { expect, test } from "vitest";

import { RoleAuthorizationPolicy } from "./role-authorization-policy";

test("parses the raw principal role and checks the permission table", () => {
  const policy = new RoleAuthorizationPolicy();
  expect(policy.roleHasPermissions("admin", { todo: ["archive"], user: ["assignRole"] })).toBe(true);
  expect(policy.roleHasPermissions("member", { todo: ["archive"] })).toBe(false);
  expect(policy.roleHasPermissions("viewer", { todo: ["read"] })).toBe(true);
});

test("unknown roles grant nothing", () => {
  const policy = new RoleAuthorizationPolicy();
  expect(policy.roleHasPermissions("superuser", { todo: ["read"] })).toBe(false);
  expect(policy.roleHasPermissions("", {})).toBe(false);
});
