import { createSharedPolicies } from "@app/common/bootstrap";
import { createFakeTxRunner } from "@app/common/cqrs/testing";
import {
  asPasswordHash,
  changeUserRole,
  createIdentityApp,
  createMemorySessionStore,
  createMemoryUserReader,
  createMemoryUserStore,
  IDENTITY_PUBLIC_ERRORS,
  identityPermissionDeclaration,
  RateLimiterUnavailableError,
  revealPassword,
  revealPasswordHash,
  type Password,
  type PasswordHash,
  type RateLimiter,
} from "@app/identity";
import { createMemoryTodoReader, createMemoryTodoStore, createTodoApp, TODO_PUBLIC_ERRORS, todoPermissionDeclaration } from "@app/todo";
import { Result } from "better-result";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { createApp } from "./app";

// Real Hono -> authentication -> oRPC -> Use cases -> SessionService, with in-memory adapters and no globals.
const { authPolicy, publicErrors } = createSharedPolicies({
  permissions: [identityPermissionDeclaration, todoPermissionDeclaration],
  publicErrors: [IDENTITY_PUBLIC_ERRORS, TODO_PUBLIC_ERRORS],
});
const todoStore = createMemoryTodoStore();
const todoReader = createMemoryTodoReader(() => todoStore.rows.values());
const userStore = createMemoryUserStore();
const userReader = createMemoryUserReader(() => userStore.rows.values());
const sessionStore = createMemorySessionStore();
const consume = vi.fn<RateLimiter["consume"]>(async () => Result.ok(true));
const runInTx = createFakeTxRunner();

const todo = createTodoApp({ todoStore, todoReader, runInTx, authPolicy });
const identity = createIdentityApp({
  userStore,
  userReader,
  sessionStore,
  hasher: {
    hash: async (password: Password) => asPasswordHash(`$fake$${revealPassword(password)}`),
    verify: async (hash: PasswordHash, candidate: string) => revealPasswordHash(hash) === `$fake$${candidate}`,
  },
  rateLimiter: { consume },
  runInTx,
  authPolicy,
});

beforeEach(() => {
  todoStore.rows.clear();
  userStore.rows.clear();
  sessionStore.rows.clear();
  consume.mockReset().mockResolvedValue(Result.ok(true));
});

const WEB_ORIGIN = "http://localhost:3000";
const rpcErrorBody = async (res: Response) => {
  const { json } = (await res.json()) as { json: { message: string; data: { _tag: string } } };
  expect(json.data).not.toHaveProperty("code");
  return json;
};
const app = createApp({ todo, identity, publicErrors, trustedOrigins: [WEB_ORIGIN] });
const post = (path: string, json?: unknown, headers: Record<string, string> = {}) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ json }) });
const ada = { email: "ada@example.com", password: "correct horse" };
const cookieFrom = (res: Response) => res.headers.get("set-cookie")!.split(";")[0]!;
async function signUp() {
  const res = await post("/rpc/auth/signUp", ada);
  expect(res.status).toBe(200);
  return cookieFrom(res);
}

function requireRefresh(cookie: string) {
  const id = cookie.slice("__Host-app_session=".length).split(".")[0]!;
  const session = sessionStore.rows.get(id)!;
  sessionStore.rows.set(id, { ...session, refreshedAt: new Date(Date.now() - 2 * 3600_000) });
}

function setOnlyUserRole(role: "admin" | "member" | "viewer") {
  const user = [...userStore.rows.values()][0]!;
  const { user: updated } = changeUserRole(user, role);
  userStore.rows.set(updated.id, updated);
}

// No secrets are ever part of a public DTO, regardless of the route.
function expectNoSecrets(json: unknown) {
  const body = JSON.stringify(json);
  for (const key of ["passwordHash", "password_hash", "secretHash", "secret_hash", "token"]) expect(body).not.toContain(key);
  expect(body).not.toContain(ada.password);
}

describe("todo use cases over HTTP", () => {
  test("GET /todos lists the caller's readable todos as plain JSON", async () => {
    expect((await app.request("/todos")).status).toBe(401);
    const cookie = await signUp();
    await post("/rpc/todo/create", { title: "ship the rest example" }, { cookie });
    await post("/rpc/todo/create", { title: "leave this open" }, { cookie });

    const listed = await app.request("/todos?status=open&limit=10", { headers: { cookie } });
    expect(listed.status).toBe(200);
    expect(listed.headers.get("content-type")).toContain("application/json");
    const body = (await listed.json()) as { todos: { title: string; status: string }[]; nextCursor: string | null };
    expect(body.todos.map((t) => t.title)).toEqual(expect.arrayContaining(["leave this open", "ship the rest example"]));
    expect(body.todos).toHaveLength(2);
    expect(body.todos.every((t) => t.status === "open")).toBe(true);
    expectNoSecrets(body);

    expect((await app.request("/todos?status=nope", { headers: { cookie } })).status).toBe(400);
    expect((await app.request("/todos?limit=0", { headers: { cookie } })).status).toBe(400);
    expect((await app.request("/todos?cursor=nope", { headers: { cookie } })).status).toBe(400);
    setOnlyUserRole("viewer");
    expect((await app.request("/todos", { headers: { cookie } })).status).toBe(200);
  });

  test("authenticated members can create and complete a todo, but cannot complete it twice", async () => {
    expect((await post("/rpc/todo/create", { title: "over http" })).status).toBe(401);
    const cookie = await signUp();
    const created = await post("/rpc/todo/create", { title: "over http" }, { cookie });
    expect(created.status).toBe(200);
    const { json: createdTodo } = (await created.json()) as { json: { id: string; status: string } };
    expect(createdTodo.status).toBe("open");
    expect((await post("/rpc/todo/complete", { todoId: createdTodo.id }, { cookie })).status).toBe(200);
    const again = await post("/rpc/todo/complete", { todoId: createdTodo.id }, { cookie });
    expect(again.status).toBe(409);
    expect((await rpcErrorBody(again)).data).toMatchObject({ _tag: "TodoTransitionNotAllowedError" });
  });
});

describe("cookie sessions", () => {
  test("sign-up always creates a member; the session is cookie-only, HttpOnly, and not cached", async () => {
    const res = await post("/rpc/auth/signUp", { ...ada, role: "admin" });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(
      /^__Host-app_session=[\w-]+\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/,
    );
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect([...userStore.rows.values()][0]!.role).toBe("member");
    expectNoSecrets(await res.json());
    const me = await app.request("/rpc/auth/me", { headers: { cookie: cookieFrom(res) } });
    expect(await me.json()).toMatchObject({ json: { user: { email: ada.email, role: "member" } } });
    expect(await (await app.request("/rpc/auth/me")).json()).toEqual({ json: null });
  });

  test("sign-in issues fresh sessions; duplicate email, bad password and rate limits map correctly", async () => {
    const first = await signUp();
    expect((await post("/rpc/auth/signUp", ada)).status).toBe(409);
    expect((await post("/rpc/auth/signIn", { ...ada, password: "wrong" })).status).toBe(401);
    const res = await post("/rpc/auth/signIn", ada);
    expect(res.status).toBe(200);
    expect(cookieFrom(res)).not.toBe(first);
    expectNoSecrets(await res.json());
    consume.mockResolvedValue(Result.ok(false));
    expect((await post("/rpc/auth/signIn", ada)).status).toBe(429);
    expect((await post("/rpc/auth/signUp", { ...ada, email: "other@example.com" })).status).toBe(429);
  });

  test("auth failures have tag-only data and user-facing messages", async () => {
    await signUp();
    const duplicate = await post("/rpc/auth/signUp", ada);
    expect([duplicate.status, (await rpcErrorBody(duplicate)).data._tag]).toEqual([409, "EmailAlreadyRegisteredError"]);
    const unknown = await post("/rpc/auth/signIn", { ...ada, email: "nobody@example.com" });
    expect([unknown.status, (await rpcErrorBody(unknown)).data._tag]).toEqual([404, "AccountNotFoundError"]);
    const wrong = await post("/rpc/auth/signIn", { ...ada, password: "wrong" });
    expect(await rpcErrorBody(wrong)).toMatchObject({ message: "Incorrect password.", data: { _tag: "IncorrectPasswordError" } });
  });

  test("a rate-limiter outage is 503 (was a 500 leaking the Redis error) and never issues a session", async () => {
    await signUp();
    consume.mockResolvedValue(
      Result.err(new RateLimiterUnavailableError({ policy: "sign-in", cause: new Error("connect ECONNREFUSED 10.0.0.5:6379") })),
    );
    const res = await post("/rpc/auth/signIn", ada);
    expect(res.status).toBe(503);
    expect(res.headers.get("set-cookie")).toBeNull();
    const text = await res.text();
    expect(text).toContain("RateLimiterUnavailableError");
    expect(text).not.toMatch(/ECONNREFUSED|10\.0\.0\.5|Redis/);
  });

  test("invalid or expired cookies are cleared and never authenticate", async () => {
    const cookie = await signUp();
    const tampered = `${cookie.slice(0, -1)}!`;
    const invalid = await app.request("/rpc/todo/list", { headers: { cookie: tampered } });
    expect(invalid.status).toBe(401);
    expect(invalid.headers.get("set-cookie")).toContain("Max-Age=0");
    const [id, session] = [...sessionStore.rows.entries()][0]!;
    sessionStore.rows.set(id, { ...session, expiresAt: new Date(0) });
    expect((await app.request("/rpc/todo/list", { headers: { cookie } })).status).toBe(401);
    expect(sessionStore.rows.size).toBe(0);
  });

  test("sliding refresh updates the cookie, including on oRPC responses", async () => {
    const cookie = await signUp();
    requireRefresh(cookie);
    const res = await app.request("/rpc/auth/me", { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain(`${cookie};`);
  });

  test("login/logout cookies supersede a pending refresh or invalid-cookie cleanup", async () => {
    const cookie = await signUp();
    requireRefresh(cookie);
    const signedIn = await post("/rpc/auth/signIn", ada, { cookie });
    expect(signedIn.headers.getSetCookie()).toHaveLength(1);
    expect(cookieFrom(signedIn)).not.toBe(cookie);

    const fresh = cookieFrom(signedIn);
    requireRefresh(fresh);
    const signedOut = await post("/rpc/auth/signOut", undefined, { cookie: fresh });
    expect(signedOut.headers.getSetCookie()).toHaveLength(1);
    expect(signedOut.headers.get("set-cookie")).toContain("Max-Age=0");

    const invalid = await post("/rpc/auth/signIn", ada, { cookie: "__Host-app_session=invalid" });
    expect(invalid.headers.getSetCookie()).toHaveLength(1);
    expect(invalid.headers.get("set-cookie")).not.toContain("Max-Age=0");
  });

  test("sign-out revokes the server session; sign-out-all revokes the rest", async () => {
    const cookie = await signUp();
    const other = cookieFrom(await post("/rpc/auth/signIn", ada));
    const out = await post("/rpc/auth/signOut", undefined, { cookie });
    expect(out.status).toBe(200);
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await app.request("/rpc/todo/list", { headers: { cookie } })).status).toBe(401);
    expect((await post("/rpc/auth/signOutAll", undefined, { cookie: other })).status).toBe(200);
    expect(sessionStore.rows.size).toBe(0);
  });

  test("a role change affects the very next request, without reissuing the session", async () => {
    const cookie = await signUp();
    expect((await app.request("/rpc/user/list", { headers: { cookie } })).status).toBe(403);
    setOnlyUserRole("admin");
    const res = await app.request("/rpc/user/list", { headers: { cookie } });
    expect(res.status).toBe(200);
    expectNoSecrets(await res.json());
    setOnlyUserRole("viewer");
    expect((await post("/rpc/todo/create", { title: "nope" }, { cookie })).status).toBe(403);
  });
});

describe("CSRF", () => {
  test.each(["https://evil.example", "http://localhost:3000.evil.example", "null"])(
    "rejects untrusted Origin %s before executing any write",
    async (origin) => {
      const res = await post("/rpc/auth/signUp", ada, { origin });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ _tag: "ForbiddenError", message: "Cross-site request blocked" });
      expect(userStore.rows.size).toBe(0);
    },
  );

  test("rejects cross-site requests without Origin; permits trusted and same-origin browser requests", async () => {
    expect((await post("/rpc/auth/signUp", ada, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post("/rpc/auth/signUp", ada, { origin: WEB_ORIGIN, "sec-fetch-site": "same-site" })).status).toBe(200);
    expect((await post("/rpc/auth/signIn", ada, { origin: "http://localhost", "sec-fetch-site": "same-origin" })).status).toBe(200);
  });

  test("GET cannot invoke mutations (oRPC needs StrictGetMethodPlugin, route metadata alone is insufficient)", async () => {
    const data = encodeURIComponent(JSON.stringify({ json: ada }));
    expect((await app.request(`/rpc/auth/signUp?data=${data}`)).status).toBe(405);
    expect(userStore.rows.size).toBe(0);
    const cookie = await signUp();
    expect((await app.request("/rpc/auth/signOut", { headers: { cookie } })).status).toBe(405);
    expect(sessionStore.rows.size).toBe(1);
  });
});

describe("probes and cookie config slice", () => {
  test("GET /health is always 200; GET /readyz reflects dependency checks without leaking internals", async () => {
    expect((await app.request("/health")).status).toBe(200);
    const ready = await app.request("/readyz");
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ status: "ok", checks: { postgres: "ok", redis: "ok" } });

    const degradedApp = createApp({
      todo,
      identity,
      publicErrors,
      trustedOrigins: [WEB_ORIGIN],
      checkReadiness: async () => ({
        status: "degraded",
        checks: { postgres: "ok", redis: "error" },
        outbox: { pending: 3, oldestAgeSeconds: 12 },
      }),
    });
    const degraded = await degradedApp.request("/readyz");
    expect(degraded.status).toBe(503);
    expect(await degraded.json()).toEqual({
      status: "degraded",
      checks: { postgres: "ok", redis: "error" },
      outbox: { pending: 3, oldestAgeSeconds: 12 },
    });
  });

  test("sessionCookieSecure=false emits plain-HTTP app_session cookie without reading env", async () => {
    const httpApp = createApp({
      todo,
      identity,
      publicErrors,
      trustedOrigins: [WEB_ORIGIN],
      sessionCookieSecure: false,
    });
    const res = await httpApp.request("/rpc/auth/signUp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: ada }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/^app_session=[\w-]+\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
  });
});
