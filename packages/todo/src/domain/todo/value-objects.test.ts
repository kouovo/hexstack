import { Result } from "better-result";
import { expect, test } from "vitest";

import { TodoId } from "./todo-id.value-object";
import { TodoStatus } from "./todo-status.value-object";
import { TodoTitle } from "./todo-title.value-object";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

const cases = [
  [ok(TodoId.create(" todo_1 ")), "todo_1"],
  [ok(TodoTitle.create(" ship it ")), "ship it"],
  [ok(TodoStatus.create("completed")), "completed"],
] as const;

test.each(cases)("value objects explicitly expose their value and public serialization (%#)", (value, expected) => {
  expect(value.value).toBe(expected);
  expect(String(value)).toBe(expected);
  expect(value.toJSON()).toBe(expected);
  expect(JSON.parse(JSON.stringify(value))).toBe(expected);
});

test("explicit value access does not change equality", () => {
  expect(ok(TodoTitle.create(" ship ")).equals(ok(TodoTitle.create("ship")))).toBe(true);
  expect(ok(TodoStatus.create("open")).equals(ok(TodoStatus.create("archived")))).toBe(false);
});
