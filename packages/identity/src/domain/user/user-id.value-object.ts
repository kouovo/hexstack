import { generateId, IdentifierValue } from "@app/common/ddd";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { UserIdRequiredError } from "./user.errors";

export const userIdSchema = z.string().trim().min(1);

declare const userIdBrand: unique symbol;
export class UserId extends IdentifierValue {
  declare protected readonly [userIdBrand]: typeof userIdBrand;

  private constructor(value: string) {
    super(value);
  }

  static create(value: string): Result<UserId, UserIdRequiredError> {
    const result = userIdSchema.safeParse(value);
    return result.success ? Result.ok(new UserId(result.data)) : Result.err(new UserIdRequiredError());
  }

  static generate(): UserId {
    return new UserId(generateId("usr"));
  }

  static rehydrate(value: string): UserId {
    return new UserId(value);
  }
}
