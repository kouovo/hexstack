import { composeAuthorizationPolicy } from "@app/common/auth";
import { createCallContext } from "@app/common/context";
import { createFakeTxRunner } from "@app/common/cqrs/testing";
import { InvalidInputError, NotFoundError } from "@app/common/errors";
import { Result } from "better-result";
import { describe, expect, test, vi } from "vitest";

import { createMemorySessionStore } from "../adapters/session.store";
import { createMemoryUserReader } from "../adapters/user.reader";
import { createMemoryUserStore } from "../adapters/user.store";
import { RateLimiterUnavailableError } from "../domain/auth.errors";
import { identityPermissionDeclaration } from "../domain/rbac/permissions";
import { revealPassword, type Password } from "../domain/user/password";
import { asPasswordHash, revealPasswordHash, type PasswordHash } from "../domain/user/password-hash";
import { asUserId } from "../domain/user/user-id";
import { createIdentityApp } from "./create-identity-app";
import type { PasswordHasher, RateLimiter } from "./ports";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

const errOf = <T, E>(result: Result<T, E>): E => {
  if (Result.isOk(result)) throw new Error("expected Err result");
  return result.error;
};

const authPolicy = composeAuthorizationPolicy([identityPermissionDeclaration]);
const anonCtx = createCallContext({ requestId: "req_anon" });
const adminCtx = createCallContext({
  requestId: "req_admin",
  principal: { userId: "usr_admin", sessionId: "sess_admin", role: "admin" },
});
const memberCtx = createCallContext({
  requestId: "req_member",
  principal: { userId: "usr_member", sessionId: "sess_member", role: "member" },
});

const fakeHasher: PasswordHasher = {
  hash: vi.fn(async (password: Password) => asPasswordHash(`$fake$${revealPassword(password)}`)),
  verify: vi.fn(async (hash: PasswordHash, candidate: string) => revealPasswordHash(hash) === `$fake$${candidate}`),
};

function setup() {
  const order: string[] = [];
  const outbox = vi.fn(async () => {});
  const userStore = createMemoryUserStore();
  const userReader = createMemoryUserReader(() => userStore.rows.values());
  const sessionStore = createMemorySessionStore();
  const limiter = { consume: vi.fn<RateLimiter["consume"]>(async () => Result.ok(true)) };
  const runInTx = createFakeTxRunner({ log: order, appendOutbox: outbox });
  const app = createIdentityApp({
    userStore,
    userReader,
    sessionStore,
    hasher: fakeHasher,
    rateLimiter: limiter,
    runInTx,
    authPolicy,
  });
  return { userStore, sessionStore, order, outbox, limiter, app };
}

const ada = { email: "Ada@Example.com", password: "correct horse", clientKey: "127.0.0.1" };

describe("sign-up / sign-in", () => {
  test("sign-up creates a member with a hashed password and a working session", async () => {
    const s = setup();
    const result = ok(await s.app.signUp(anonCtx, ada));
    expect(result.user).toMatchObject({ email: "ada@example.com", role: "member" });
    expect(result.user).not.toHaveProperty("passwordHash");
    expect(revealPasswordHash([...s.userStore.rows.values()][0]!.passwordHash)).toBe("$fake$correct horse");
    const validated = await s.app.sessions.validate(result.token);
    expect(validated?.user.id).toBe(result.user.id);
    expect(validated?.user).not.toHaveProperty("passwordHash");
  });

  test("the password policy is enforced at the use-case boundary before anything is hashed or stored", async () => {
    const s = setup();
    vi.mocked(fakeHasher.hash).mockClear();
    const err = errOf(await s.app.signUp(anonCtx, { ...ada, password: "short" }));
    expect(err).toBeInstanceOf(InvalidInputError);
    expect(err.message).toMatch(/at least 8 characters/);
    expect(fakeHasher.hash).not.toHaveBeenCalled();
    expect(s.userStore.rows.size).toBe(0);
  });

  test("duplicate email (lookup) returns Err(EmailAlreadyRegisteredError), no second hash", async () => {
    const s = setup();
    ok(await s.app.signUp(anonCtx, ada));
    vi.mocked(fakeHasher.hash).mockClear();
    expect(errOf(await s.app.signUp(anonCtx, { ...ada, email: "ADA@example.com" }))).toMatchObject({
      _tag: "EmailAlreadyRegisteredError",
      detectedBy: "lookup",
    });
    expect(fakeHasher.hash).not.toHaveBeenCalled();
  });

  test("racing duplicate rolls back: no session, no event", async () => {
    const s = setup();
    ok(await s.app.signUp(anonCtx, ada));
    s.outbox.mockClear();
    const sessionsBefore = s.sessionStore.rows.size;
    vi.spyOn(s.userStore, "findByEmail").mockResolvedValueOnce(undefined);
    expect(errOf(await s.app.signUp(anonCtx, ada))).toMatchObject({
      _tag: "EmailAlreadyRegisteredError",
      detectedBy: "unique-constraint",
    });
    expect(s.order.at(-1)).toBe("rollback");
    expect(s.sessionStore.rows.size).toBe(sessionsBefore);
    expect(s.outbox).not.toHaveBeenCalled();
  });

  test("sign-in issues a brand-new session each time", async () => {
    const s = setup();
    const up = ok(await s.app.signUp(anonCtx, ada));
    const a = ok(await s.app.signIn(anonCtx, ada));
    const b = ok(await s.app.signIn(anonCtx, ada));
    expect(new Set([up.token, a.token, b.token]).size).toBe(3);
    expect(s.sessionStore.rows.size).toBe(3);
  });

  test("unknown email and wrong password return distinct errors; no session is created", async () => {
    const s = setup();
    const up = ok(await s.app.signUp(anonCtx, ada));
    expect(errOf(await s.app.signIn(anonCtx, { ...ada, email: "bob@example.com" }))).toMatchObject({
      _tag: "AccountNotFoundError",
    });
    expect(errOf(await s.app.signIn(anonCtx, { ...ada, password: "wrong password" }))).toMatchObject({
      _tag: "IncorrectPasswordError",
      userId: up.user.id,
    });
    expect(s.sessionStore.rows.size).toBe(1);
  });

  test("rate limit is checked before hashing; buckets are per account for sign-in, per client for sign-up", async () => {
    const s = setup();
    ok(await s.app.signUp(anonCtx, ada));
    expect(s.limiter.consume).toHaveBeenLastCalledWith(expect.objectContaining({ name: "sign-up" }), "127.0.0.1");
    s.limiter.consume.mockResolvedValueOnce(Result.ok(false));
    vi.mocked(fakeHasher.verify).mockClear();
    expect(errOf(await s.app.signIn(anonCtx, ada))).toMatchObject({
      _tag: "RateLimitedError",
      policy: "sign-in",
      retryAfterSeconds: 60,
    });
    expect(fakeHasher.verify).not.toHaveBeenCalled();
    expect(s.limiter.consume).toHaveBeenLastCalledWith(expect.objectContaining({ name: "sign-in" }), "ada@example.com");
    s.limiter.consume.mockResolvedValueOnce(Result.ok(false));
    vi.mocked(fakeHasher.hash).mockClear();
    expect(errOf(await s.app.signUp(anonCtx, { ...ada, email: "other@example.com" }))).toMatchObject({
      _tag: "RateLimitedError",
      policy: "sign-up",
    });
    expect(fakeHasher.hash).not.toHaveBeenCalled();
  });

  test("an unavailable rate limiter fails closed for both commands, before any hashing", async () => {
    const s = setup();
    ok(await s.app.signUp(anonCtx, ada));
    const unavailable = new RateLimiterUnavailableError({ policy: "sign-in", cause: new Error("ECONNREFUSED") });
    s.limiter.consume.mockResolvedValue(Result.err(unavailable));
    vi.mocked(fakeHasher.verify).mockClear();
    vi.mocked(fakeHasher.hash).mockClear();
    expect(errOf(await s.app.signIn(anonCtx, ada))).toBe(unavailable);
    expect(errOf(await s.app.signUp(anonCtx, { ...ada, email: "other@example.com" }))).toBe(unavailable);
    expect(fakeHasher.verify).not.toHaveBeenCalled();
    expect(fakeHasher.hash).not.toHaveBeenCalled();
  });

  test("infrastructure failures still throw unchanged", async () => {
    const s = setup();
    const failure = new Error("connection terminated");
    vi.spyOn(s.userStore, "findByEmail").mockRejectedValueOnce(failure);
    await expect(s.app.signIn(anonCtx, ada)).rejects.toBe(failure);
  });

  test("current user: a deleted user returns Err(SessionUserMissingError)", async () => {
    expect(errOf(await setup().app.getCurrentUser(memberCtx, { userId: "usr_deleted" }))).toMatchObject({
      _tag: "SessionUserMissingError",
      userId: "usr_deleted",
    });
  });
});

describe("sessions", () => {
  test("tampered, unknown and malformed tokens are rejected", async () => {
    const s = setup();
    const { token } = ok(await s.app.signUp(anonCtx, ada));
    const [id] = token.split(".");
    expect(await s.app.sessions.validate(`${id}.${"A".repeat(43)}`)).toBeNull();
    expect(await s.app.sessions.validate(`${"B".repeat(20)}.${token.split(".")[1]}`)).toBeNull();
    expect(await s.app.sessions.validate("garbage")).toBeNull();
  });

  test("expired sessions are rejected and deleted", async () => {
    const s = setup();
    const { token } = ok(await s.app.signUp(anonCtx, ada));
    expect(await s.app.sessions.validate(token, new Date(Date.now() + 31 * 24 * 3600_000))).toBeNull();
    expect(s.sessionStore.rows.size).toBe(0);
  });

  test("validation slides the expiry at most once per interval", async () => {
    const s = setup();
    const { token } = ok(await s.app.signUp(anonCtx, ada));
    expect((await s.app.sessions.validate(token))?.refreshed).toBe(false);
    expect((await s.app.sessions.validate(token, new Date(Date.now() + 2 * 3600_000)))?.refreshed).toBe(true);
  });

  test("sign-out deletes this session; sign-out-all deletes every session of the user", async () => {
    const s = setup();
    const up = ok(await s.app.signUp(anonCtx, ada));
    const other = ok(await s.app.signIn(anonCtx, ada));
    const first = await s.app.sessions.validate(up.token);
    ok(await s.app.signOut(memberCtx, { sessionId: first!.session.id }));
    expect(await s.app.sessions.validate(up.token)).toBeNull();
    expect(await s.app.sessions.validate(other.token)).not.toBeNull();
    ok(await s.app.signOutAll(memberCtx, { userId: asUserId(up.user.id) }));
    expect(await s.app.sessions.validate(other.token)).toBeNull();
  });
});

describe("roles", () => {
  test("assignRole takes effect on the next validation", async () => {
    const s = setup();
    const { token, user } = ok(await s.app.signUp(anonCtx, ada));
    expect(ok(await s.app.getCurrentUser(memberCtx, { userId: user.id })).permissions).toEqual({});
    ok(await s.app.assignRole(adminCtx, { userId: user.id, role: "admin" }));
    expect((await s.app.sessions.validate(token))?.user.role).toBe("admin");
    expect(ok(await s.app.getCurrentUser(adminCtx, { userId: user.id })).permissions.user).toEqual(["list", "assignRole"]);
  });

  test("unknown user -> Err(NotFoundError)", async () => {
    expect(errOf(await setup().app.assignRole(adminCtx, { userId: "usr_missing", role: "admin" }))).toBeInstanceOf(NotFoundError);
  });
});
