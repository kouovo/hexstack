import { Result } from "better-result";
import { expect, test } from "vitest";

import { completeTodo, createTodo } from "../domain/todo/todo";
import { parseTodoTitle } from "../domain/todo/todo-title";
import { rowToTodo, toTodoDTO, todoToRow } from "./todo.mapper";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

test("rowToTodo and todoToRow round-trip open and completed todos", () => {
  const at = new Date("2024-01-01T00:00:00.000Z");
  const { todo: open } = createTodo(ok(parseTodoTitle("open item")), { at });
  expect(rowToTodo(todoToRow(open))).toEqual(open);

  const { todo: completed } = ok(completeTodo(open, at));
  expect(rowToTodo(todoToRow(completed))).toEqual(completed);

  expect(toTodoDTO(completed)).toEqual({
    id: completed.id,
    title: "open item",
    status: "completed",
    completedAt: at.toISOString(),
    completionNotifiedAt: null,
    createdAt: at.toISOString(),
    updatedAt: at.toISOString(),
  });
});
