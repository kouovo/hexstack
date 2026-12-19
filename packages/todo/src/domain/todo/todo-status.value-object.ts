import { defineStateMachine, ValueObject } from "@app/common/ddd";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { TodoStatusInvalidError } from "./todo.errors";

export const todoStatusSchema = z.enum(["open", "completed", "archived"]);
export type TodoStatusValue = z.infer<typeof todoStatusSchema>;

/** Every allowed status change lives here; the entity and the conditional UPDATE both rely on it. */
export const todoStatusMachine = defineStateMachine<TodoStatusValue>("todo", {
  open: ["completed", "archived"],
  completed: ["archived"],
  archived: [],
});

export class TodoStatus extends ValueObject<TodoStatusValue> {
  private constructor(value: TodoStatusValue) {
    super(value);
  }

  get value(): TodoStatusValue {
    return this.state;
  }
  override toString(): string {
    return this.state;
  }
  toJSON(): TodoStatusValue {
    return this.state;
  }

  static create(value: string): Result<TodoStatus, TodoStatusInvalidError> {
    const parsed = todoStatusSchema.safeParse(value);
    return parsed.success ? Result.ok(new TodoStatus(parsed.data)) : Result.err(new TodoStatusInvalidError(value));
  }

  static open(): TodoStatus {
    return new TodoStatus("open");
  }

  /** Trusted constructor for an already-parsed status (persisted rows, boundary parsers); does not re-validate. */
  static rehydrate(value: TodoStatusValue): TodoStatus {
    return new TodoStatus(value);
  }

  canTransitionTo(next: TodoStatusValue): boolean {
    return todoStatusMachine.can(this.value, next);
  }
}
