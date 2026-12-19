import { generateId, IdentifierValue } from "@app/common/ddd";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { TodoIdRequiredError } from "./todo.errors";

export const todoIdSchema = z.string().trim().min(1);

declare const todoIdBrand: unique symbol;
export class TodoId extends IdentifierValue {
  declare protected readonly [todoIdBrand]: typeof todoIdBrand;

  private constructor(value: string) {
    super(value);
  }

  static create(value: string): Result<TodoId, TodoIdRequiredError> {
    const result = todoIdSchema.safeParse(value);
    return result.success ? Result.ok(new TodoId(result.data)) : Result.err(new TodoIdRequiredError());
  }

  static generate(): TodoId {
    return new TodoId(generateId("todo"));
  }

  static rehydrate(value: string): TodoId {
    return new TodoId(value.trim());
  }
}
