import { createTestDatabase, type TestDatabase } from "@app/common/db/testing";
import { decodeCursor } from "@app/common/pagination";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import { TODO_TABLE } from "./todo.database";
import { createKyselyTodoReader } from "./todo.reader";

let testDb: TestDatabase;
let reader: ReturnType<typeof createKyselyTodoReader>;

beforeAll(async () => {
  testDb = await createTestDatabase();
  reader = createKyselyTodoReader(testDb.db);
}, 30_000);
beforeEach(async () => {
  await testDb.pglite.exec(`DELETE FROM ${TODO_TABLE};`);
});
afterAll(async () => {
  await testDb?.close();
});

const at = (second: number) => new Date(Date.UTC(2024, 0, 1, 0, 0, second));

async function insertTodo(id: string, title: string, status: string, createdAt: Date) {
  await testDb.db
    .insertInto(TODO_TABLE)
    .values({
      id,
      title,
      status,
      completed_at: status === "completed" ? createdAt : null,
      completion_notified_at: null,
      created_at: createdAt,
      updated_at: createdAt,
    })
    .execute();
}

test("lists todo read models newest first with optional status filter and limit", async () => {
  await insertTodo("todo_a", "a", "open", at(1));
  await insertTodo("todo_b", "b", "completed", at(2));
  await insertTodo("todo_c", "c", "open", at(3));

  expect((await reader.list({ limit: 10 })).todos.map((todo) => todo.title)).toEqual(["c", "b", "a"]);
  expect((await reader.list({ status: "open", limit: 10 })).todos.map((todo) => todo.title)).toEqual(["c", "a"]);
  expect((await reader.list({ limit: 2 })).todos.map((todo) => todo.title)).toEqual(["c", "b"]);

  expect((await reader.list({ status: "open", limit: 10 })).todos).toContainEqual({
    id: "todo_a",
    title: "a",
    status: "open",
    completedAt: null,
    completionNotifiedAt: null,
    createdAt: at(1).toISOString(),
    updatedAt: at(1).toISOString(),
  });
});

test("paginates newest first with the (created_at, id) keyset cursor", async () => {
  await insertTodo("todo_a", "a", "open", at(1));
  await insertTodo("todo_c", "c", "open", at(2));
  await insertTodo("todo_b", "b", "open", at(2));

  const first = await reader.list({ limit: 2 });
  expect(first.todos.map((todo) => todo.id)).toEqual(["todo_c", "todo_b"]);
  expect(decodeCursor(first.nextCursor ?? "")).toEqual({ createdAt: at(2).toISOString(), id: "todo_b" });

  const second = await reader.list({ limit: 2, cursor: decodeCursor(first.nextCursor ?? "") });
  expect(second.todos.map((todo) => todo.id)).toEqual(["todo_a"]);
  expect(second.nextCursor).toBeNull();
});
