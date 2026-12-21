import { generateId } from "@app/common/ddd";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { TodoIdRequiredError } from "./todo.errors";

export const todoIdSchema = z.string().trim().min(1);

export type TodoId = string & { readonly __brand: "TodoId" };

export function parseTodoId(raw: string): Result<TodoId, TodoIdRequiredError> {
  const result = todoIdSchema.safeParse(raw);
  return result.success ? Result.ok(result.data as TodoId) : Result.err(new TodoIdRequiredError());
}

export function generateTodoId(): TodoId {
  return generateId("todo") as TodoId;
}

/** Trusted constructor for values already validated at a boundary or read from storage. */
export function asTodoId(value: string): TodoId {
  return value.trim() as TodoId;
}
