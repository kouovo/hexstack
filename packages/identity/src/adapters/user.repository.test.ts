import { DomainEventTracker } from "@app/common/cqrs";
import { ApplicationTransactionAdapter } from "@app/common/db";
import { createTestDatabase, type TestDatabase } from "@app/common/db/testing";
import { Result } from "better-result";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import { SignUpCommandHandler, signUpCommand } from "../app/command/sign-up.command";
import { SessionService } from "../app/session.service";
import { PasswordHash } from "../domain/user/password-hash.value-object";
import { UserEmailSpecification } from "../domain/user/specs/user-email.specification";
import { UserIdSpecification } from "../domain/user/specs/user-id.specification";
import { UserEmail } from "../domain/user/user-email.value-object";
import { UserId } from "../domain/user/user-id.value-object";
import { UserRole } from "../domain/user/user-role.value-object";
import { UserEntity } from "../domain/user/user.entity";
import { SESSION_TABLE, USER_TABLE } from "./identity.database";
import { KyselySessionRepository } from "./session.repository";
import { KyselyUserReader } from "./user.reader";
import { KyselyUserRepository } from "./user.repository";

let db: TestDatabase;
let users: KyselyUserRepository;
let userReader: KyselyUserReader;
let sessionRows: KyselySessionRepository;
let sessions: SessionService;
let transaction: ApplicationTransactionAdapter;

const noEvents = { publishMany: async () => [] };

beforeAll(async () => {
  db = await createTestDatabase();
  transaction = new ApplicationTransactionAdapter(db.transactions);
  users = new KyselyUserRepository(db.transactions, new DomainEventTracker(transaction, noEvents, noEvents, new Set()));
  userReader = new KyselyUserReader(db.transactions);
  sessionRows = new KyselySessionRepository(db.transactions);
  sessions = new SessionService(sessionRows, userReader);
}, 30_000);
beforeEach(async () => {
  await db.pglite.exec(`DELETE FROM ${SESSION_TABLE}; DELETE FROM ${USER_TABLE};`);
});
afterAll(async () => {
  await db?.close();
});

/** A fixture without pending events, so it can be inserted outside a transaction. */
const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

const newUser = (email = "ada@example.com") => {
  const user = UserEntity.signUp(ok(UserEmail.create(email)), PasswordHash.rehydrate("$argon2id$stub"));
  user.clearDomainEvents();
  return user;
};

test("users round-trip and are found by id / email specs", async () => {
  const user = newUser();
  expect(await users.insert(user)).toEqual(Result.ok());
  expect((await users.findOne(new UserIdSpecification(user.id)))?.email.value).toBe("ada@example.com");
  expect((await users.findOne(new UserEmailSpecification(ok(UserEmail.create("ADA@example.com")))))?.id.value).toBe(user.id.value);
});

test("the unique email index turns a racing duplicate into an Err(EmailAlreadyRegisteredError)", async () => {
  expect(await users.insert(newUser())).toEqual(Result.ok());
  const duplicate = await users.insert(newUser());
  expect(duplicate).toMatchObject({
    status: "error",
    error: {
      _tag: "EmailAlreadyRegisteredError",
      detectedBy: "unique-constraint",
      cause: expect.objectContaining({ code: "23505" }),
    },
  });
});

test("other database failures are not expected failures: they still throw, unchanged", async () => {
  // Unrelated role CHECK violations (23514) keep the original driver error.
  const user = newUser();
  // Bypass UserRole validation so the mapped record carries a role the CHECK constraint rejects.
  Object.defineProperty(user, "role", { value: { value: "superuser" } as unknown as UserRole });
  await expect(users.insert(user)).rejects.toMatchObject({ code: "23514" });
});

test("a racing duplicate inside the sign-up transaction rolls back the account and its session", async () => {
  const handler = new SignUpCommandHandler(
    users,
    { hash: async () => PasswordHash.rehydrate("$stub"), verify: async () => false },
    { consume: async () => Result.ok(true) },
    sessions,
    transaction,
  );
  const existing = newUser();
  await users.insert(existing);
  // The pre-check misses (as if the other sign-up had not committed yet); the unique index decides.
  const findOne = users.findOne.bind(users);
  users.findOne = async () => undefined;
  try {
    const result = await handler.execute(signUpCommand.parse({ email: "ada@example.com", password: "correct horse", clientKey: "test" }));
    expect(result).toMatchObject({
      status: "error",
      error: { _tag: "EmailAlreadyRegisteredError", detectedBy: "unique-constraint" },
    });
  } finally {
    users.findOne = findOne;
  }
  expect(await db.queryBuilder.selectFrom(USER_TABLE).select("id").execute()).toEqual([{ id: existing.id.value }]);
  expect(await db.queryBuilder.selectFrom(SESSION_TABLE).selectAll().execute()).toEqual([]);
});

test("the password hash round-trips as an opaque value object", async () => {
  const user = newUser();
  await users.insert(user);
  const loaded = await users.findOne(new UserIdSpecification(user.id));
  expect(loaded?.passwordHash).toBeInstanceOf(PasswordHash);
  expect(loaded?.passwordHash.value).toBe("$argon2id$stub");
});

test("role changes persist; the CHECK constraint rejects unknown roles at the database too", async () => {
  const user = newUser();
  await users.insert(user);
  user.changeRole(ok(UserRole.create("admin"))); // records UserRoleChangedEvent: persisted in a transaction
  await transaction.run(async () => {
    await users.update(user);
    return Result.ok();
  });
  expect((await users.findOne(new UserIdSpecification(user.id)))?.role.value).toBe("admin");
  await expect(db.pglite.exec(`UPDATE ${USER_TABLE} SET role = 'root'`)).rejects.toThrow();
});

test("sessions: only the secret hash is stored; validate / refresh / revoke work against the table", async () => {
  const user = newUser();
  await users.insert(user);
  const { token, session } = await sessions.start(user.id);

  const row = await db.queryBuilder.selectFrom(SESSION_TABLE).selectAll().executeTakeFirstOrThrow();
  expect(row.secret_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(token).not.toContain(row.secret_hash);
  expect(token.split(".")[1]).not.toBe(row.secret_hash);

  expect((await sessions.validate(token))?.user.id).toBe(user.id.value);
  const later = new Date(Date.now() + 2 * 3600_000);
  expect((await sessions.validate(token, later))?.refreshed).toBe(true);
  expect((await sessionRows.findById(session.id.value))!.refreshedAt).toEqual(later);

  await sessions.revoke(session.id.value);
  expect(await sessions.validate(token)).toBeNull();
});

test("expired sessions are cleaned up; deleting a user cascades to their sessions", async () => {
  const user = newUser();
  await users.insert(user);
  await sessions.start(user.id, new Date("2000-01-01T00:00:00Z"));
  const live = await sessions.start(user.id);
  expect(await sessions.deleteExpired()).toBe(1);

  await db.pglite.exec(`DELETE FROM ${USER_TABLE}`);
  expect(await sessionRows.findById(live.session.id.value)).toBeUndefined();
});

test("sign-up rolls back the account when creating its session fails", async () => {
  class FailingSessionRepository extends KyselySessionRepository {
    override async insert(): Promise<void> {
      throw new Error("session insert failed");
    }
  }
  const failedSessions = new SessionService(new FailingSessionRepository(db.transactions), userReader);
  const handler = new SignUpCommandHandler(
    users,
    { hash: async () => PasswordHash.rehydrate("$stub"), verify: async () => false },
    { consume: async () => Result.ok(true) },
    failedSessions,
    transaction,
  );
  await expect(
    handler.execute(signUpCommand.parse({ email: "ada@example.com", password: "correct horse", clientKey: "test" })),
  ).rejects.toThrow("session insert failed");
  expect(await db.queryBuilder.selectFrom(USER_TABLE).selectAll().execute()).toEqual([]);
  expect(await db.queryBuilder.selectFrom(SESSION_TABLE).selectAll().execute()).toEqual([]);
});

test("sign-out-all removes every session of that user only", async () => {
  const [a, b] = [newUser("a@example.com"), newUser("b@example.com")];
  await users.insert(a);
  await users.insert(b);
  await sessions.start(a.id);
  await sessions.start(a.id);
  const keep = await sessions.start(b.id);
  await sessions.revokeAll(ok(UserId.create(a.id.value)));
  expect(await db.queryBuilder.selectFrom(SESSION_TABLE).select("id").execute()).toEqual([{ id: keep.session.id.value }]);
});
