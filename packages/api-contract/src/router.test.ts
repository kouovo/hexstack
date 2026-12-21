import { composeAuthorizationPolicy } from "@app/common/auth";
import { registerApplication } from "@app/common/bootstrap";
import { type RequestPrincipal, requestContextStorage } from "@app/common/context";
import { requestAuthOf } from "@app/common/cqrs";
import { APPLICATION_TRANSACTION_PORT } from "@app/common/cqrs";
import { FakeApplicationTransaction } from "@app/common/cqrs/testing";
import { container } from "@app/common/di";
import { DOMAIN_EVENT_OUTBOX } from "@app/common/events";
import { pageOf } from "@app/common/pagination";
import {
  IDENTITY_HANDLERS,
  identityContext,
  identityPermissionDeclaration,
  PASSWORD_HASHER,
  RATE_LIMITER,
  SESSION_REPO,
  type UserReader,
  type UserRepository,
  USER_READER,
  USER_REPO,
} from "@app/identity";
import { PasswordHash, UserEmail, UserEntity, UserId, UserRole } from "@app/identity";
import {
  TODO_HANDLERS,
  type TodoReader,
  type TodoRepository,
  TODO_READER,
  TODO_REPO,
  todoContext,
  todoPermissionDeclaration,
} from "@app/todo";
import type { TodoEntity } from "@app/todo";
import { createRouterClient } from "@orpc/server";
import { Result } from "better-result";
import { beforeAll, describe, expect, test, vi } from "vitest";

import { appRouter as router } from "./router";

const todos = new Map<string, TodoEntity>();
const todoRepo: TodoRepository = {
  insert: async (todo) => void todos.set(todo.id.value, todo),
  findOne: async (spec) => [...todos.values()].find((todo) => spec.isSatisfiedBy(todo)),
  updateIfStatus: async () => true,
  markCompletionNotified: async () => true,
};
const todoReader: TodoReader = {
  list: async ({ status, limit, cursor }) => {
    const rows = [...todos.values()]
      .filter((todo) => status === undefined || todo.status.value === status)
      .map((todo) => ({
        id: todo.id.value,
        title: todo.title.value,
        status: todo.status.value,
        completedAt: todo.completedAt?.toISOString() ?? null,
        completionNotifiedAt: todo.completionNotifiedAt?.toISOString() ?? null,
        createdAt: todo.createdAt.toISOString(),
        updatedAt: todo.updatedAt.toISOString(),
      }))
      .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .filter(
        (todo) => cursor === undefined || todo.createdAt < cursor.createdAt || (todo.createdAt === cursor.createdAt && todo.id < cursor.id),
      );
    const page = pageOf(rows, limit, (todo) => ({ createdAt: todo.createdAt, id: todo.id }));
    return { todos: page.items, nextCursor: page.nextCursor };
  },
};

const users = new Map<string, UserEntity>();
const userRepo: UserRepository = {
  findOne: async (spec) => [...users.values()].find((user) => spec.isSatisfiedBy(user)),
  insert: async (user) => {
    users.set(user.id.value, user);
    return Result.ok();
  },
  update: async (user) => void users.set(user.id.value, user),
};
const userReader: UserReader = {
  list: async ({ email, limit, cursor }) => {
    const rows = [...users.values()]
      .filter((user) => email === undefined || user.email.value === email)
      .map((user) => ({ id: user.id.value, email: user.email.value, role: user.role.value, createdAt: user.createdAt.toISOString() }))
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .filter(
        (user) => cursor === undefined || user.createdAt > cursor.createdAt || (user.createdAt === cursor.createdAt && user.id > cursor.id),
      );
    const page = pageOf(rows, limit, (user) => ({ createdAt: user.createdAt, id: user.id }));
    return { users: page.items, nextCursor: page.nextCursor };
  },
  findById: async (id) => {
    const user = users.get(id);
    return user
      ? { id: user.id.value, email: user.email.value, role: user.role.value, createdAt: user.createdAt.toISOString() }
      : undefined;
  },
};

function seedUser(role: string): RequestPrincipal {
  const user = UserEntity.rehydrate({
    id: UserId.generate(),
    email: UserEmail.create(`${role}-${users.size}@example.com`).unwrap(),
    passwordHash: PasswordHash.rehydrate("$stub"),
    role: UserRole.create(role).unwrap(),
    createdAt: new Date(0),
    updatedAt: new Date(0),
  });
  users.set(user.id.value, user);
  return { userId: user.id.value, sessionId: `sess-${role}`, role };
}

beforeAll(() => {
  container.register(TODO_REPO, { useValue: todoRepo });
  container.register(TODO_READER, { useValue: todoReader });
  container.register(USER_REPO, { useValue: userRepo });
  container.register(USER_READER, { useValue: userReader });
  container.register(DOMAIN_EVENT_OUTBOX, { useValue: { publishMany: vi.fn(async () => []) } });
  // Sign-up/sign-in over HTTP (cookies, CSRF) are covered in apps/api/src/app.test.ts.
  container.register(PASSWORD_HASHER, { useValue: {} });
  container.register(RATE_LIMITER, { useValue: {} });
  container.register(SESSION_REPO, { useValue: {} });
  container.register(APPLICATION_TRANSACTION_PORT, { useValue: new FakeApplicationTransaction() });
  registerApplication([identityContext, todoContext]);
});

function clientAs(principal?: RequestPrincipal) {
  const client = createRouterClient(router, { context: () => ({ resHeaders: new Headers() }) });
  const run = <T>(fn: (c: typeof client) => Promise<T>) => requestContextStorage.run({ requestId: "test", principal }, () => fn(client));
  return run;
}

describe("authentication (secure by default)", () => {
  test("anonymous callers get 401 on every non-public procedure", async () => {
    const anon = clientAs();
    await expect(anon((c) => c.todo.list())).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(anon((c) => c.todo.create({ title: "x" }))).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(anon((c) => c.user.list())).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(anon((c) => c.auth.signOut())).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  test("public procedures work anonymously; auth.me is null when signed out", async () => {
    const anon = clientAs();
    expect(await anon((c) => c.ping())).toBe("pong");
    expect(await anon((c) => c.auth.me())).toBeNull();
  });

  test("auth.me returns the user and their effective permissions", async () => {
    const member = clientAs(seedUser("member"));
    expect(await member((c) => c.auth.me())).toMatchObject({
      user: { role: "member" },
      permissions: { todo: ["create", "read", "complete"] },
    });
  });
});

describe("RBAC via meta.permissions", () => {
  test("viewer: read only", async () => {
    const viewer = clientAs(seedUser("viewer"));
    await expect(viewer((c) => c.todo.list())).resolves.toEqual({ todos: expect.any(Array), nextCursor: null });
    await expect(viewer((c) => c.todo.list({ cursor: "not-a-cursor" }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(viewer((c) => c.todo.create({ title: "nope" }))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("member: create + complete, but not archive or user management", async () => {
    const member = clientAs(seedUser("member"));
    const todo = await member((c) => c.todo.create({ title: "via rpc" }));
    expect((await member((c) => c.todo.complete({ todoId: todo.id }))).status).toBe("completed");
    await expect(member((c) => c.todo.archive({ todoId: todo.id }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(member((c) => c.user.list())).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("admin: archive and assign roles", async () => {
    const admin = clientAs(seedUser("admin"));
    const target = seedUser("viewer");
    const todo = await admin((c) => c.todo.create({ title: "admin" }));
    expect((await admin((c) => c.todo.archive({ todoId: todo.id }))).status).toBe("archived");
    expect(await admin((c) => c.user.assignRole({ userId: target.userId, role: "member" }))).toMatchObject({ role: "member" });
    expect((await admin((c) => c.user.list())).users.map((u) => u.role)).toContain("admin");
  });

  test("domain errors still map to typed errors behind the RBAC check", async () => {
    const member = clientAs(seedUser("member"));
    await expect(member((c) => c.todo.complete({ todoId: "todo_missing" }))).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "This todo no longer exists. Refresh the list.",
      data: { _tag: "TodoNotFoundError", metadata: { todoId: "todo_missing" } },
    });
    await expect(member((c) => c.todo.create({ title: "" }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("todo status changes: domain Err results -> oRPC boundary", () => {
  test("an illegal transition is a tagged 409 with user-safe wording", async () => {
    const member = clientAs(seedUser("member"));
    const todo = await member((c) => c.todo.create({ title: "twice" }));
    await member((c) => c.todo.complete({ todoId: todo.id }));
    const error = await member((c) => c.todo.complete({ todoId: todo.id })).catch((caught) => caught);
    expect(error).toMatchObject({
      code: "CONFLICT",
      status: 409,
      message: "This todo is already completed, so it can't be completed. Refresh to see its current state.",
      data: {
        _tag: "TodoTransitionNotAllowedError",
        metadata: { todoId: todo.id, from: "completed", to: "completed" },
      },
    });
    expect(error.message).not.toContain("todoStatusMachine"); // the internal message stays server-side
  });

  test("losing the concurrent update is a tagged 409", async () => {
    const admin = clientAs(seedUser("admin"));
    const todo = await admin((c) => c.todo.create({ title: "race" }));
    const update = vi.spyOn(todoRepo, "updateIfStatus").mockResolvedValueOnce(false);
    await expect(admin((c) => c.todo.archive({ todoId: todo.id }))).rejects.toMatchObject({
      code: "CONFLICT",
      data: { _tag: "TodoModifiedConcurrentlyError", metadata: { todoId: todo.id } },
    });
    update.mockRestore();
  });

  test("an infrastructure failure inside the use case is a generic 500 that reveals nothing", async () => {
    const member = clientAs(seedUser("member"));
    const todo = await member((c) => c.todo.create({ title: "db down" }));
    const update = vi.spyOn(todoRepo, "updateIfStatus").mockRejectedValueOnce(new Error("terminating connection on host db-primary-7"));
    const error = await member((c) => c.todo.complete({ todoId: todo.id })).catch((caught) => caught);
    update.mockRestore();
    expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR", status: 500 });
    expect(JSON.stringify(error.toJSON())).not.toContain("db-primary-7");
  });
});

describe("permission catalog", () => {
  test("every bound use case declares auth, and required permissions exist in the context catalogs", () => {
    const declarations = [identityPermissionDeclaration, todoPermissionDeclaration];
    const statements: Record<string, readonly string[]> = Object.assign({}, ...declarations.map(({ statements }) => statements));
    for (const handler of [...IDENTITY_HANDLERS, ...TODO_HANDLERS]) {
      const auth = requestAuthOf(handler.definition);
      expect(auth, `${handler.definition.name} has no auth declaration`).toBeDefined();
      if (!auth || "public" in auth) continue;
      for (const [resource, actions] of Object.entries(auth.permissions)) {
        for (const action of actions ?? []) {
          expect(statements[resource] ?? [], `${handler.definition.name} requires ${resource}:${action}`).toContain(action);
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
