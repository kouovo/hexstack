import { defineStateMachine } from "@app/common/ddd";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { TodoStatusInvalidError } from "./todo.errors";

export const todoStatusSchema = z.enum(["open", "completed", "archived"]);
export type TodoStatus = z.infer<typeof todoStatusSchema>;

/** Every allowed status change lives here; domain functions and conditional UPDATEs both rely on it. */
export const todoStatusMachine = defineStateMachine<TodoStatus>("todo", {
  open: ["completed", "archived"],
  completed: ["archived"],
  archived: [],
});

export function parseTodoStatus(raw: string): Result<TodoStatus, TodoStatusInvalidError> {
  const parsed = todoStatusSchema.safeParse(raw);
  return parsed.success ? Result.ok(parsed.data) : Result.err(new TodoStatusInvalidError(raw));
}
