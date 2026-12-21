import { createTestDatabase, type TestDatabase } from "@app/common/db/testing";
import { decodeCursor } from "@app/common/pagination";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import { USER_TABLE } from "./identity.database";
import { createKyselyUserReader } from "./user.reader";

let testDb: TestDatabase;
let reader: ReturnType<typeof createKyselyUserReader>;

beforeAll(async () => {
  testDb = await createTestDatabase();
  reader = createKyselyUserReader(testDb.db);
}, 30_000);
beforeEach(async () => {
  await testDb.pglite.exec(`DELETE FROM ${USER_TABLE};`);
});
afterAll(async () => {
  await testDb?.close();
});

const at = (second: number) => new Date(Date.UTC(2024, 0, 1, 0, 0, second));

async function insertUser(id: string, email: string, role: string, createdAt: Date) {
  await testDb.db
    .insertInto(USER_TABLE)
    .values({
      id,
      password_hash: "$argon2id$stub",
      role,
      email,
      created_at: createdAt,
      updated_at: createdAt,
    })
    .execute();
}

test("lists user read models oldest first without selecting the password hash", async () => {
  await insertUser("usr_a", "a@example.com", "member", at(1));
  await insertUser("usr_b", "b@example.com", "admin", at(2));

  expect(await reader.list({ limit: 10 })).toEqual({
    users: [
      { id: "usr_a", email: "a@example.com", role: "member", createdAt: at(1).toISOString() },
      { id: "usr_b", email: "b@example.com", role: "admin", createdAt: at(2).toISOString() },
    ],
    nextCursor: null,
  });
  expect(await reader.list({ email: "b@example.com", limit: 10 })).toEqual({
    users: [{ id: "usr_b", email: "b@example.com", role: "admin", createdAt: at(2).toISOString() }],
    nextCursor: null,
  });
  expect((await reader.list({ limit: 1 })).users).toHaveLength(1);
  expect(await reader.findById("usr_b")).toEqual({
    id: "usr_b",
    email: "b@example.com",
    role: "admin",
    createdAt: at(2).toISOString(),
  });
  expect(await reader.findById("usr_missing")).toBeUndefined();
});

test("paginates by the (created_at, id) keyset cursor without skipping or repeating rows", async () => {
  await insertUser("usr_b", "b@example.com", "member", at(1));
  await insertUser("usr_a", "a@example.com", "member", at(1));
  await insertUser("usr_c", "c@example.com", "member", at(2));

  const first = await reader.list({ limit: 2 });
  expect(first.users.map((user) => user.id)).toEqual(["usr_a", "usr_b"]);
  expect(decodeCursor(first.nextCursor ?? "")).toEqual({ createdAt: at(1).toISOString(), id: "usr_b" });

  const second = await reader.list({ limit: 2, cursor: decodeCursor(first.nextCursor ?? "") });
  expect(second.users.map((user) => user.id)).toEqual(["usr_c"]);
  expect(second.nextCursor).toBeNull();
});
