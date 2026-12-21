import { composeAuthorizationPolicy } from "@app/common/auth";
import { createSharedPolicies } from "@app/common/bootstrap";
import { createCallContext, type RequestPrincipal } from "@app/common/context";
import { createFakeTxRunner } from "@app/common/cqrs/testing";
import {
  asPasswordHash,
  createIdentityApp,
  createMemorySessionStore,
  createMemoryUserReader,
  createMemoryUserStore,
  IDENTITY_PUBLIC_ERRORS,
  identityPermissionDeclaration,
  parseUserEmail,
  parseUserRole,
  signUpUser,
} from "@app/identity";
import {
  createMemoryTodoReader,
  createMemoryTodoStore,
  createTodoApp,
  TODO_OUTBOX_EVENTS,
  TODO_PUBLIC_ERRORS,
  todoPermissionDeclaration,
} from "@app/todo";
import { createRouterClient } from "@orpc/server";
import { Result } from "better-result";
import { describe, expect, test, vi } from "vitest";

import { createAppRouter } from "./router";

function setup() {
  const { authPolicy, publicErrors } = createSharedPolicies({
    permissions: [identityPermissionDeclaration, todoPermissionDeclaration],
    publicErrors: [IDENTITY_PUBLIC_ERRORS, TODO_PUBLIC_ERRORS],
  });
  const todoStore = createMemoryTodoStore();
  const todoReader = createMemoryTodoReader(() => todoStore.rows.values());
  const userStore = createMemoryUserStore();
  const userReader = createMemoryUserReader(() => userStore.rows.values());
  const sessionStore = createMemorySessionStore();
  const runInTx = createFakeTxRunner({ durableEventNames: new Set(TODO_OUTBOX_EVENTS) });

  const todo = createTodoApp({ todoStore, todoReader, runInTx, authPolicy });
  const identity = createIdentityApp({
    userStore,
    userReader,
    sessionStore,
    hasher: { hash: async () => asPasswordHash("$stub"), verify: async () => true },
    rateLimiter: { consume: async () => Result.ok(true) },
    runInTx,
    authPolicy,
  });
  const router = createAppRouter({ todo, identity });

  function seedUser(role: string): RequestPrincipal {
    const email = parseUserEmail(`${role}-${userStore.rows.size}@example.com`).unwrap();
    const { user } = signUpUser(email, asPasswordHash("$stub"), { at: new Date(0) });
    const withRole = { ...user, role: parseUserRole(role).unwrap() };
    userStore.rows.set(withRole.id, withRole);
    return { userId: withRole.id, sessionId: `sess-${role}`, role };
  }

  function clientAs(principal?: RequestPrincipal) {
    return createRouterClient(router, {
      context: () => ({
        resHeaders: new Headers(),
        callContext: createCallContext({ requestId: "test", principal }),
        publicErrors,
      }),
    });
  }

  return { todoStore, todo, identity, router, seedUser, clientAs };
}

describe("authentication (secure by default)", () => {
  test("anonymous callers get 401 on every non-public procedure", async () => {
    const c = setup().clientAs();
    await expect(c.todo.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(c.todo.create({ title: "x" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(c.user.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(c.auth.signOut()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  test("public procedures work anonymously; auth.me is null when signed out", async () => {
    const c = setup().clientAs();
    expect(await c.ping()).toBe("pong");
    expect(await c.auth.me()).toBeNull();
  });

  test("auth.me returns the user and their effective permissions", async () => {
    const s = setup();
    const c = s.clientAs(s.seedUser("member"));
    expect(await c.auth.me()).toMatchObject({
      user: { role: "member" },
      permissions: { todo: ["create", "read", "complete"] },
    });
  });
});

describe("RBAC via use-case auth declarations", () => {
  test("viewer: read only", async () => {
    const s = setup();
    const c = s.clientAs(s.seedUser("viewer"));
    await expect(c.todo.list()).resolves.toEqual({ todos: expect.any(Array), nextCursor: null });
    await expect(c.todo.list({ cursor: "not-a-cursor" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(c.todo.create({ title: "nope" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("member: create + complete, but not archive or user management", async () => {
    const s = setup();
    const c = s.clientAs(s.seedUser("member"));
    const todo = await c.todo.create({ title: "via rpc" });
    expect((await c.todo.complete({ todoId: todo.id })).status).toBe("completed");
    await expect(c.todo.archive({ todoId: todo.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c.user.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("admin: archive and assign roles", async () => {
    const s = setup();
    const admin = s.clientAs(s.seedUser("admin"));
    const target = s.seedUser("viewer");
    const todo = await admin.todo.create({ title: "admin" });
    expect((await admin.todo.archive({ todoId: todo.id })).status).toBe("archived");
    expect(await admin.user.assignRole({ userId: target.userId, role: "member" })).toMatchObject({ role: "member" });
    expect((await admin.user.list()).users.map((u) => u.role)).toContain("admin");
  });

  test("domain errors still map to typed errors behind the RBAC check", async () => {
    const s = setup();
    const c = s.clientAs(s.seedUser("member"));
    await expect(c.todo.complete({ todoId: "todo_missing" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "This todo no longer exists. Refresh the list.",
      data: { _tag: "TodoNotFoundError", metadata: { todoId: "todo_missing" } },
    });
    await expect(c.todo.create({ title: "" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("todo status changes: domain Err results -> oRPC boundary", () => {
  test("an illegal transition is a tagged 409 with user-safe wording", async () => {
    const s = setup();
    const c = s.clientAs(s.seedUser("member"));
    const todo = await c.todo.create({ title: "twice" });
    await c.todo.complete({ todoId: todo.id });
    const error = await c.todo.complete({ todoId: todo.id }).catch((caught) => caught);
    expect(error).toMatchObject({
      code: "CONFLICT",
      status: 409,
      message: "This todo is already completed, so it can't be completed. Refresh to see its current state.",
      data: {
        _tag: "TodoTransitionNotAllowedError",
        metadata: { todoId: todo.id, from: "completed", to: "completed" },
      },
    });
    expect(error.message).not.toContain("todoStatusMachine");
  });

  test("losing the concurrent update is a tagged 409", async () => {
    const s = setup();
    const admin = s.clientAs(s.seedUser("admin"));
    const todo = await admin.todo.create({ title: "race" });
    const update = vi.spyOn(s.todoStore, "updateIfStatus").mockResolvedValueOnce(false);
    await expect(admin.todo.archive({ todoId: todo.id })).rejects.toMatchObject({
      code: "CONFLICT",
      data: { _tag: "TodoModifiedConcurrentlyError", metadata: { todoId: todo.id } },
    });
    update.mockRestore();
  });

  test("an infrastructure failure inside the use case is a generic 500 that reveals nothing", async () => {
    const s = setup();
    const c = s.clientAs(s.seedUser("member"));
    const todo = await c.todo.create({ title: "db down" });
    const update = vi.spyOn(s.todoStore, "updateIfStatus").mockRejectedValueOnce(new Error("terminating connection on host db-primary-7"));
    const error = await c.todo.complete({ todoId: todo.id }).catch((caught) => caught);
    update.mockRestore();
    expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR", status: 500 });
    expect(JSON.stringify(error.toJSON())).not.toContain("db-primary-7");
  });
});

describe("permission catalog", () => {
  test("every use case declares auth, and required permissions exist in the context catalogs", () => {
    const s = setup();
    const declarations = [identityPermissionDeclaration, todoPermissionDeclaration];
    const statements: Record<string, readonly string[]> = Object.assign({}, ...declarations.map(({ statements }) => statements));
    for (const useCase of [...s.identity.useCases, ...s.todo.useCases]) {
      const { name, auth } = useCase.meta;
      expect(auth, `${name} has no auth declaration`).toBeDefined();
      if ("public" in auth) continue;
      for (const [resource, actions] of Object.entries(auth.permissions)) {
        for (const action of actions ?? []) {
          expect(statements[resource] ?? [], `${name} requires ${resource}:${action}`).toContain(action);
        }
      }
    }
  });

  test("the composed policy grants each role only its declared permissions", () => {
    const policy = composeAuthorizationPolicy([identityPermissionDeclaration, todoPermissionDeclaration]);
    expect(policy.roleHasPermissions("viewer", { todo: ["read"] })).toBe(true);
    expect(policy.roleHasPermissions("viewer", { todo: ["create"] })).toBe(false);
    expect(policy.roleHasPermissions("member", { todo: ["complete"] })).toBe(true);
    expect(policy.roleHasPermissions("member", { user: ["list"] })).toBe(false);
    expect(policy.roleHasPermissions("admin", { todo: ["archive"], user: ["assignRole"] })).toBe(true);
    expect(policy.roleHasPermissions("ghost", {})).toBe(false);
  });
});
