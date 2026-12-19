import { isDomainError } from "@app/common/ddd";
import { Result } from "better-result";
import { expect, test } from "vitest";

import { TodoId } from "./todo-id.value-object";
import { TodoStatus } from "./todo-status.value-object";
import { TodoTitle } from "./todo-title.value-object";
import { TodoIdRequiredError, TodoStatusInvalidError, TodoTitleInvalidError } from "./todo.errors";

const cases = [
  [() => TodoId.create(" "), TodoIdRequiredError, { field: "todoId" }],
  [() => TodoTitle.create(" "), TodoTitleInvalidError, { length: 0, minLength: 1, maxLength: 200 }],
  [() => TodoTitle.create("x".repeat(201)), TodoTitleInvalidError, { length: 201 }],
  [() => TodoStatus.create("paused"), TodoStatusInvalidError, { status: "paused" }],
] as const;

test.each(cases)("invalid value returns its specific domain error (%#)", (create, ErrorClass, fields) => {
  const result: Result<unknown, Error> = create();
  expect(Result.isError(result)).toBe(true);
  if (Result.isOk(result)) throw new Error("expected Err result");
  const error = result.error;
  expect(isDomainError(error)).toBe(true);
  expect(error).toBeInstanceOf(ErrorClass);
  expect(error).toMatchObject({ _tag: ErrorClass.name, retryable: false, ...fields });
  expect(error).not.toHaveProperty("code");
});
