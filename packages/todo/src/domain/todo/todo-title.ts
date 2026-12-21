import { z } from "@app/common/zod";
import { Result } from "better-result";

import { TodoTitleInvalidError } from "./todo.errors";

export const todoTitleSchema = z.string().trim().min(1).max(200);

export type TodoTitle = string & { readonly __brand: "TodoTitle" };

export function parseTodoTitle(raw: string): Result<TodoTitle, TodoTitleInvalidError> {
  const result = todoTitleSchema.safeParse(raw);
  return result.success ? Result.ok(result.data as TodoTitle) : Result.err(new TodoTitleInvalidError(raw.trim().length));
}

/** Trusted constructor for values already validated at a boundary or read from storage. */
export function asTodoTitle(value: string): TodoTitle {
  return value as TodoTitle;
}
