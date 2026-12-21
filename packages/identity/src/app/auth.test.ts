import { composeAuthorizationPolicy } from "@app/common/auth";
import { DomainEventTracker } from "@app/common/cqrs";
import { FakeApplicationTransaction, parsedHandler } from "@app/common/cqrs/testing";
import { NotFoundError } from "@app/common/errors";
import { pageOf } from "@app/common/pagination";
import { Result } from "better-result";
import { describe, expect, test, vi } from "vitest";

import type { SessionRepository } from "../adapters/session.repository";
import type { UserReader } from "../adapters/user.reader";
import type { UserRepository } from "../adapters/user.repository";
import { RateLimiterUnavailableError } from "../domain/auth.errors";
import { identityPermissionDeclaration } from "../domain/rbac/permissions";
import type { SessionEntity } from "../domain/session/session.entity";
import { PasswordHash } from "../domain/user/password-hash.value-object";
import type { Password } from "../domain/user/password.value-object";
import type { UserSpecification } from "../domain/user/specs/user.specification";
import { UserId } from "../domain/user/user-id.value-object";
import type { UserEntity } from "../domain/user/user.entity";
import { EmailAlreadyRegisteredError } from "../domain/user/user.errors";
import { AssignRoleCommandHandler, assignRoleCommand } from "./command/assign-role.command";
import { SignInCommandHandler, signInCommand } from "./command/sign-in.command";
import { SignOutAllCommandHandler, SignOutCommandHandler } from "./command/sign-out.command";
import { SignUpCommandHandler, signUpCommand } from "./command/sign-up.command";
import type { PasswordHasher } from "./password-hasher.port";
import { GetCurrentUserQueryHandler } from "./query/get-current-user.query";
import type { RateLimiter } from "./rate-limiter.port";
import { SessionService } from "./session.service";
import { toUserDTO } from "./user.mapper";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

const errOf = <T, E>(result: Result<T, E>): E => {
  if (Result.isOk(result)) throw new Error("expected Err result");
  return result.error;
};

class InMemoryUsers implements UserRepository {
  readonly rows = new Map<string, UserEntity>();
  constructor(private readonly events: DomainEventTracker) {}
  async findOne(spec: UserSpecification) {
    return [...this.rows.values()].find((user) => spec.isSatisfiedBy(user));
  }
  async insert(user: UserEntity): Promise<Result<void, EmailAlreadyRegisteredError>> {
    this.events.track(user);
    if ([...this.rows.values()].some((u) => u.email.equals(user.email))) {
      return Result.err(new EmailAlreadyRegisteredError({ detectedBy: "unique-constraint" }));
    }
    this.rows.set(user.id.value, user);
    return Result.ok();
  }
  async update(user: UserEntity) {
    this.events.track(user);
    this.rows.set(user.id.value, user);
  }
}

class InMemorySessions implements SessionRepository {
  readonly rows = new Map<string, SessionEntity>();
  async findById(id: string) {
    return this.rows.get(id);
  }
  async insert(session: SessionEntity) {
    this.rows.set(session.id.value, session);
  }
  async update(session: SessionEntity) {
    this.rows.set(session.id.value, session);
  }
  async delete(id: string) {
    this.rows.delete(id);
  }
  async deleteByUserId(userId: UserId) {
    for (const [id, s] of this.rows) if (s.userId.equals(userId)) this.rows.delete(id);
  }
  async deleteExpired(now: Date) {
    let n = 0;
    for (const [id, s] of this.rows) {
      if (s.isExpired(now)) {
        this.rows.delete(id);
        n++;
      }
    }
    return n;
  }
}

const fakeHasher: PasswordHasher = {
  hash: vi.fn(async (password: Password) => PasswordHash.rehydrate(`$fake$${password.reveal()}`)),
  verify: vi.fn(async (hash: PasswordHash, candidate: string) => hash.value === `$fake$${candidate}`),
};

function setup() {
  const order: string[] = [];
  const transaction = new FakeApplicationTransaction(order);
  const outbox = { publishMany: vi.fn(async () => []) };
  const eventBus = { publishMany: vi.fn(async () => []) };
  const users = new InMemoryUsers(new DomainEventTracker(transaction, outbox, eventBus, new Set()));
  const sessionRows = new InMemorySessions();
  const limiter = { consume: vi.fn<RateLimiter["consume"]>(async () => Result.ok(true)) };
  const userReader: UserReader = {
    list: async ({ email, limit, cursor }) => {
      const rows = [...users.rows.values()]
        .filter((user) => email === undefined || user.email.value === email)
        .map(toUserDTO)
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .filter(
          (user) =>
            cursor === undefined || user.createdAt > cursor.createdAt || (user.createdAt === cursor.createdAt && user.id > cursor.id),
        );
      const page = pageOf(rows, limit, (user) => ({ createdAt: user.createdAt, id: user.id }));
      return { users: page.items, nextCursor: page.nextCursor };
    },
    findById: async (id) => {
      const user = users.rows.get(id);
      return user ? toUserDTO(user) : undefined;
    },
  };
  const sessions = new SessionService(sessionRows, userReader);
  const signUpHandler = new SignUpCommandHandler(users, fakeHasher, limiter, sessions, transaction);
  const signInHandler = new SignInCommandHandler(users, fakeHasher, limiter, sessions);
  const assignRoleHandler = new AssignRoleCommandHandler(users, transaction);
  return {
    users,
    order,
    outbox,
    sessionRows,
    sessions,
    limiter,
    signUp: parsedHandler(signUpCommand, (input) => signUpHandler.execute(input)),
    signIn: parsedHandler(signInCommand, (input) => signInHandler.execute(input)),
    signOut: new SignOutCommandHandler(sessions),
    signOutAll: new SignOutAllCommandHandler(sessions),
    assignRole: parsedHandler(assignRoleCommand, (input) => assignRoleHandler.execute(input)),
    me: new GetCurrentUserQueryHandler(userReader, composeAuthorizationPolicy([identityPermissionDeclaration])),
  };
}

const ada = { email: "Ada@Example.com", password: "correct horse", clientKey: "127.0.0.1" };

describe("sign-up / sign-in", () => {
  test("sign-up creates a member with a hashed password and a working session", async () => {
    const s = setup();
    const result = ok(await s.signUp.execute(ada));
    expect(result.user).toMatchObject({ email: "ada@example.com", role: "member" });
    expect(result.user).not.toHaveProperty("passwordHash");
    expect([...s.users.rows.values()][0]!.passwordHash.value).toBe("$fake$correct horse");
    const validated = await s.sessions.validate(result.token);
    expect(validated?.user.id).toBe(result.user.id);
    expect(validated?.user).not.toHaveProperty("passwordHash");
  });

  test("the password policy is enforced at the command boundary before anything is hashed or stored", async () => {
    const s = setup();
    vi.mocked(fakeHasher.hash).mockClear();
    await expect(s.signUp.execute({ ...ada, password: "short" })).rejects.toThrow(/at least 8 characters/);
    expect(fakeHasher.hash).not.toHaveBeenCalled();
    expect(s.users.rows.size).toBe(0);
  });

  test("duplicate email (lookup) returns Err(EmailAlreadyRegisteredError), no second hash", async () => {
    const s = setup();
    ok(await s.signUp.execute(ada));
    vi.mocked(fakeHasher.hash).mockClear();
    expect(errOf(await s.signUp.execute({ ...ada, email: "ADA@example.com" }))).toMatchObject({
      _tag: "EmailAlreadyRegisteredError",
      detectedBy: "lookup",
    });
    expect(fakeHasher.hash).not.toHaveBeenCalled();
  });

  test("racing duplicate rolls back: no session, no event", async () => {
    const s = setup();
    ok(await s.signUp.execute(ada));
    s.outbox.publishMany.mockClear();
    const sessionsBefore = s.sessionRows.rows.size;
    vi.spyOn(s.users, "findOne").mockResolvedValueOnce(undefined);
    expect(errOf(await s.signUp.execute(ada))).toMatchObject({
      _tag: "EmailAlreadyRegisteredError",
      detectedBy: "unique-constraint",
    });
    expect(s.order.at(-1)).toBe("rollback");
    expect(s.sessionRows.rows.size).toBe(sessionsBefore);
    expect(s.outbox.publishMany).not.toHaveBeenCalled();
  });

  test("sign-in issues a brand-new session each time", async () => {
    const s = setup();
    const up = ok(await s.signUp.execute(ada));
    const a = ok(await s.signIn.execute(ada));
    const b = ok(await s.signIn.execute(ada));
    expect(new Set([up.token, a.token, b.token]).size).toBe(3);
    expect(s.sessionRows.rows.size).toBe(3);
  });

  test("unknown email and wrong password return distinct errors; no session is created", async () => {
    const s = setup();
    const up = ok(await s.signUp.execute(ada));
    expect(errOf(await s.signIn.execute({ ...ada, email: "bob@example.com" }))).toMatchObject({
      _tag: "AccountNotFoundError",
    });
    expect(errOf(await s.signIn.execute({ ...ada, password: "wrong password" }))).toMatchObject({
      _tag: "IncorrectPasswordError",
      userId: up.user.id,
    });
    expect(s.sessionRows.rows.size).toBe(1);
  });

  test("rate limit is checked before hashing; buckets are per account for sign-in, per client for sign-up", async () => {
    const s = setup();
    ok(await s.signUp.execute(ada));
    expect(s.limiter.consume).toHaveBeenLastCalledWith(expect.objectContaining({ name: "sign-up" }), "127.0.0.1");
    s.limiter.consume.mockResolvedValueOnce(Result.ok(false));
    vi.mocked(fakeHasher.verify).mockClear();
    expect(errOf(await s.signIn.execute(ada))).toMatchObject({
      _tag: "RateLimitedError",
      policy: "sign-in",
      retryAfterSeconds: 60,
    });
    expect(fakeHasher.verify).not.toHaveBeenCalled();
    expect(s.limiter.consume).toHaveBeenLastCalledWith(expect.objectContaining({ name: "sign-in" }), "ada@example.com");
    s.limiter.consume.mockResolvedValueOnce(Result.ok(false));
    vi.mocked(fakeHasher.hash).mockClear();
    expect(errOf(await s.signUp.execute({ ...ada, email: "other@example.com" }))).toMatchObject({
      _tag: "RateLimitedError",
      policy: "sign-up",
    });
    expect(fakeHasher.hash).not.toHaveBeenCalled();
  });

  test("an unavailable rate limiter fails closed for both commands, before any hashing", async () => {
    const s = setup();
    ok(await s.signUp.execute(ada));
    const unavailable = new RateLimiterUnavailableError({ policy: "sign-in", cause: new Error("ECONNREFUSED") });
    s.limiter.consume.mockResolvedValue(Result.err(unavailable));
    vi.mocked(fakeHasher.verify).mockClear();
    vi.mocked(fakeHasher.hash).mockClear();
    expect(errOf(await s.signIn.execute(ada))).toBe(unavailable);
    expect(errOf(await s.signUp.execute({ ...ada, email: "other@example.com" }))).toBe(unavailable);
    expect(fakeHasher.verify).not.toHaveBeenCalled();
    expect(fakeHasher.hash).not.toHaveBeenCalled();
  });

  test("infrastructure failures still throw unchanged", async () => {
    const s = setup();
    const failure = new Error("connection terminated");
    vi.spyOn(s.users, "findOne").mockRejectedValueOnce(failure);
    await expect(s.signIn.execute(ada)).rejects.toBe(failure);
  });

  test("current user: a deleted user returns Err(SessionUserMissingError)", async () => {
    expect(errOf(await setup().me.execute({ userId: UserId.rehydrate("usr_deleted") }))).toMatchObject({
      _tag: "SessionUserMissingError",
      userId: "usr_deleted",
    });
  });
});

describe("sessions", () => {
  test("tampered, unknown and malformed tokens are rejected", async () => {
    const s = setup();
    const { token } = ok(await s.signUp.execute(ada));
    const [id] = token.split(".");
    expect(await s.sessions.validate(`${id}.${"A".repeat(43)}`)).toBeNull();
    expect(await s.sessions.validate(`${"B".repeat(20)}.${token.split(".")[1]}`)).toBeNull();
    expect(await s.sessions.validate("garbage")).toBeNull();
  });
  test("expired sessions are rejected and deleted", async () => {
    const s = setup();
    const { token } = ok(await s.signUp.execute(ada));
    expect(await s.sessions.validate(token, new Date(Date.now() + 31 * 24 * 3600_000))).toBeNull();
    expect(s.sessionRows.rows.size).toBe(0);
  });
  test("validation slides the expiry at most once per interval", async () => {
    const s = setup();
    const { token } = ok(await s.signUp.execute(ada));
    expect((await s.sessions.validate(token))?.refreshed).toBe(false);
    expect((await s.sessions.validate(token, new Date(Date.now() + 2 * 3600_000)))?.refreshed).toBe(true);
  });
  test("sign-out deletes this session; sign-out-all deletes every session of the user", async () => {
    const s = setup();
    const up = ok(await s.signUp.execute(ada));
    const other = ok(await s.signIn.execute(ada));
    const first = await s.sessions.validate(up.token);
    ok(await s.signOut.execute({ sessionId: first!.session.id.value }));
    expect(await s.sessions.validate(up.token)).toBeNull();
    expect(await s.sessions.validate(other.token)).not.toBeNull();
    ok(await s.signOutAll.execute({ userId: UserId.rehydrate(up.user.id) }));
    expect(await s.sessions.validate(other.token)).toBeNull();
  });
});

describe("roles", () => {
  test("assignRole takes effect on the next validation", async () => {
    const s = setup();
    const { token, user } = ok(await s.signUp.execute(ada));
    expect(ok(await s.me.execute({ userId: UserId.rehydrate(user.id) })).permissions).toEqual({});
    ok(await s.assignRole.execute({ userId: user.id, role: "admin" }));
    expect((await s.sessions.validate(token))?.user.role).toBe("admin");
    expect(ok(await s.me.execute({ userId: UserId.rehydrate(user.id) })).permissions.user).toEqual(["list", "assignRole"]);
  });
  test("unknown user -> Err(NotFoundError)", async () => {
    expect(errOf(await setup().assignRole.execute({ userId: "usr_missing", role: "admin" }))).toBeInstanceOf(NotFoundError);
  });
});
