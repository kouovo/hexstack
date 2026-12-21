import { composeAuthorizationPolicy } from "@app/common/auth";
import { createCallContext } from "@app/common/context";
import { createTestDatabase, type TestDatabase } from "@app/common/db/testing";
import { Result } from "better-result";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import { createIdentityApp } from "../app/create-identity-app";
import { createSessionService } from "../app/session.service";
import { identityPermissionDeclaration } from "../domain/rbac/permissions";
import { asPasswordHash, revealPasswordHash } from "../domain/user/password-hash";
import { changeUserRole, signUpUser, type User } from "../domain/user/user";
import { parseUserEmail } from "../domain/user/user-email";
import { asUserId } from "../domain/user/user-id";
import { SESSION_TABLE, USER_TABLE } from "./identity.database";
import { createKyselySessionStore } from "./session.store";
import { createKyselyUserReader } from "./user.reader";
import { createKyselyUserStore } from "./user.store";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

const authPolicy = composeAuthorizationPolicy([identityPermissionDeclaration]);
const anonCtx = createCallContext({ requestId: "req_sql" });

let testDb: TestDatabase;

beforeAll(async () => {
  testDb = await createTestDatabase();
}, 30_000);
beforeEach(async () => {
  await testDb.pglite.exec(`DELETE FROM ${SESSION_TABLE}; DELETE FROM ${USER_TABLE};`);
});
afterAll(async () => {
  await testDb?.close();
});

const newUser = (email = "ada@example.com"): User => signUpUser(ok(parseUserEmail(email)), asPasswordHash("$argon2id$stub")).user;

function makeStores() {
  const userStore = createKyselyUserStore(testDb.db);
  const userReader = createKyselyUserReader(testDb.db);
  const sessionStore = createKyselySessionStore(testDb.db);
  const sessions = createSessionService({ sessionStore, userReader });
  return { userStore, userReader, sessionStore, sessions };
}

test("users round-trip and are found by id and email", async () => {
  const { userStore } = makeStores();
  const user = newUser();
  ok(
    await testDb.runInTx(async (tx) => {
      const inserted = await userStore.insert(tx, user);
      return inserted.map(() => ({ value: undefined }));
    }),
  );

  const byId = ok(await testDb.runInTx(async (tx) => Result.ok({ value: await userStore.findById(tx, user.id) })));
  expect(byId?.email).toBe("ada@example.com");
  expect(revealPasswordHash(byId!.passwordHash)).toBe("$argon2id$stub");

  const byEmail = await userStore.findByEmail(ok(parseUserEmail("ADA@example.com")));
  expect(byEmail?.id).toBe(user.id);
});

test("the unique email index turns a racing duplicate into an Err(EmailAlreadyRegisteredError)", async () => {
  const { userStore } = makeStores();
  ok(await testDb.runInTx(async (tx) => (await userStore.insert(tx, newUser())).map(() => ({ value: undefined }))));
  const duplicate = await testDb.runInTx(async (tx) => (await userStore.insert(tx, newUser())).map(() => ({ value: undefined })));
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
  const { userStore } = makeStores();
  const corrupt = { ...newUser(), role: "superuser" as User["role"] };
  await expect(testDb.runInTx(async (tx) => (await userStore.insert(tx, corrupt)).map(() => ({ value: undefined })))).rejects.toMatchObject(
    { code: "23514" },
  );
});

test("a racing duplicate inside the sign-up transaction rolls back the account and its session", async () => {
  const { userStore, userReader, sessionStore } = makeStores();
  const existing = newUser();
  ok(await testDb.runInTx(async (tx) => (await userStore.insert(tx, existing)).map(() => ({ value: undefined }))));

  const app = createIdentityApp({
    userStore: { ...userStore, findByEmail: async () => undefined },
    userReader,
    sessionStore,
    hasher: { hash: async () => asPasswordHash("$stub"), verify: async () => false },
    rateLimiter: { consume: async () => Result.ok(true) },
    runInTx: testDb.runInTx,
    authPolicy,
  });

  const result = await app.signUp(anonCtx, { email: "ada@example.com", password: "correct horse", clientKey: "test" });
  expect(result).toMatchObject({
    status: "error",
    error: { _tag: "EmailAlreadyRegisteredError", detectedBy: "unique-constraint" },
  });
  expect(await testDb.db.selectFrom(USER_TABLE).select("id").execute()).toEqual([{ id: existing.id }]);
  expect(await testDb.db.selectFrom(SESSION_TABLE).selectAll().execute()).toEqual([]);
});

test("role changes persist; the CHECK constraint rejects unknown roles at the database too", async () => {
  const { userStore } = makeStores();
  const user = newUser();
  ok(await testDb.runInTx(async (tx) => (await userStore.insert(tx, user)).map(() => ({ value: undefined }))));

  const { user: promoted, events } = changeUserRole(user, "admin");
  ok(
    await testDb.runInTx(async (tx) => {
      await userStore.update(tx, promoted);
      return Result.ok({ value: undefined, domainEvents: events });
    }),
  );
  const loaded = ok(await testDb.runInTx(async (tx) => Result.ok({ value: await userStore.findById(tx, user.id) })));
  expect(loaded?.role).toBe("admin");
  await expect(testDb.pglite.exec(`UPDATE ${USER_TABLE} SET role = 'root'`)).rejects.toThrow();
});

test("sessions: only the secret hash is stored; validate / refresh / revoke work against the table", async () => {
  const { userStore, sessionStore, sessions } = makeStores();
  const user = newUser();
  ok(await testDb.runInTx(async (tx) => (await userStore.insert(tx, user)).map(() => ({ value: undefined }))));

  const { token, session } = await sessions.start(user.id);
  const row = await testDb.db.selectFrom(SESSION_TABLE).selectAll().executeTakeFirstOrThrow();
  expect(row.secret_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(token).not.toContain(row.secret_hash);
  expect(token.split(".")[1]).not.toBe(row.secret_hash);

  expect((await sessions.validate(token))?.user.id).toBe(user.id);
  const later = new Date(Date.now() + 2 * 3600_000);
  expect((await sessions.validate(token, later))?.refreshed).toBe(true);
  expect((await sessionStore.findById(session.id))!.refreshedAt).toEqual(later);

  await sessions.revoke(session.id);
  expect(await sessions.validate(token)).toBeNull();
});

test("expired sessions are cleaned up; deleting a user cascades to their sessions", async () => {
  const { userStore, sessionStore, sessions } = makeStores();
  const user = newUser();
  ok(await testDb.runInTx(async (tx) => (await userStore.insert(tx, user)).map(() => ({ value: undefined }))));
  await sessions.start(user.id, { at: new Date("2000-01-01T00:00:00Z") });
  const live = await sessions.start(user.id);
  expect(await sessions.deleteExpired()).toBe(1);

  await testDb.pglite.exec(`DELETE FROM ${USER_TABLE}`);
  expect(await sessionStore.findById(live.session.id)).toBeUndefined();
});

test("sign-up rolls back the account when creating its session fails", async () => {
  const { userStore, userReader, sessionStore } = makeStores();
  const failingSessions = {
    ...sessionStore,
    insert: async () => {
      throw new Error("session insert failed");
    },
  };
  const app = createIdentityApp({
    userStore,
    userReader,
    sessionStore: failingSessions,
    hasher: { hash: async () => asPasswordHash("$stub"), verify: async () => false },
    rateLimiter: { consume: async () => Result.ok(true) },
    runInTx: testDb.runInTx,
    authPolicy,
  });

  await expect(app.signUp(anonCtx, { email: "ada@example.com", password: "correct horse", clientKey: "test" })).rejects.toThrow(
    "session insert failed",
  );
  expect(await testDb.db.selectFrom(USER_TABLE).selectAll().execute()).toEqual([]);
  expect(await testDb.db.selectFrom(SESSION_TABLE).selectAll().execute()).toEqual([]);
});

test("sign-out-all removes every session of that user only", async () => {
  const { userStore, sessions } = makeStores();
  const [a, b] = [newUser("a@example.com"), newUser("b@example.com")];
  ok(
    await testDb.runInTx(async (tx) => {
      await userStore.insert(tx, a);
      await userStore.insert(tx, b);
      return Result.ok({ value: undefined });
    }),
  );
  await sessions.start(a.id);
  await sessions.start(a.id);
  const keep = await sessions.start(b.id);
  await sessions.revokeAll(asUserId(a.id));
  expect(await testDb.db.selectFrom(SESSION_TABLE).select("id").execute()).toEqual([{ id: keep.session.id }]);
});
