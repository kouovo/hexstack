import { ValueObject } from "@app/common/ddd";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { TodoTitleInvalidError } from "./todo.errors";

export const todoTitleSchema = z.string().trim().min(1).max(200);

export class TodoTitle extends ValueObject<string> {
  private constructor(value: string) {
    super(value);
  }

  get value(): string {
    return this.state;
  }
  override toString(): string {
    return this.state;
  }
  toJSON(): string {
    return this.state;
  }

  static create(value: string): Result<TodoTitle, TodoTitleInvalidError> {
    const result = todoTitleSchema.safeParse(value);
    return result.success ? Result.ok(new TodoTitle(result.data)) : Result.err(new TodoTitleInvalidError(value.trim().length));
  }

  /** Trusted constructor for an already-validated title (persisted rows, boundary parsers); does not re-validate. */
  static rehydrate(value: string): TodoTitle {
    return new TodoTitle(value);
  }
}
