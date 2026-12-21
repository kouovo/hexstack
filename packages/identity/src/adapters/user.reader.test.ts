import { createTestDatabase, type TestDatabase } from "@app/common/db/testing";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import { USER_TABLE } from "./identity.database";
import { KyselyUserReader } from "./user.reader";

let db: TestDatabase;
let reader: KyselyUserReader;

beforeAll(async () => {
  db = await createTestDatabase();
  reader = new KyselyUserReader(db.transactions);
}, 30_000);
beforeEach(async () => {
  await db.pglite.exec(`DELETE FROM ${USER_TABLE};`);
});
afterAll(async () => {
  await db?.close();
});

const at = (second: number) => new Date(Date.UTC(2024, 0, 1, 0, 0, second));

async function insertUser(id: string, email: string, role: string, createdAt: Date) {
  await db.queryBuilder
    .insertInto(USER_TABLE)
    .values({
      id,
      email,
      password_hash: "$argon2id$stub",
      role,
      created_at: createdAt,
      updated_at: createdAt,
    })
    .execute();
}

test("lists user read models oldest first without selecting the password hash", async () => {
  await insertUser("usr_a", "a@example.com", "member", at(1));
  await insertUser("usr_b", "b@example.com", "admin", at(2));

  expect(await reader.list({ limit: 10 })).toEqual([
    { id: "usr_a", email: "a@example.com", role: "member", createdAt: at(1).toISOString() },
    { id: "usr_b", email: "b@example.com", role: "admin", createdAt: at(2).toISOString() },
  ]);
  expect(await reader.list({ email: "b@example.com", limit: 10 })).toEqual([
    { id: "usr_b", email: "b@example.com", role: "admin", createdAt: at(2).toISOString() },
  ]);
  expect(await reader.list({ limit: 1 })).toHaveLength(1);
  expect(await reader.findById("usr_b")).toEqual({
    id: "usr_b",
    email: "b@example.com",
    role: "admin",
    createdAt: at(2).toISOString(),
  });
  expect(await reader.findById("usr_missing")).toBeUndefined();
});
