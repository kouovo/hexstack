import { ValueObject } from "@app/common/ddd";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { UserEmailInvalidError } from "./user.errors";

/** Trimmed and lower-cased so the unique index and look-ups agree. */
export const userEmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

export class UserEmail extends ValueObject<string> {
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

  static create(value: string): Result<UserEmail, UserEmailInvalidError> {
    const result = userEmailSchema.safeParse(value);
    return result.success ? Result.ok(new UserEmail(result.data)) : Result.err(new UserEmailInvalidError());
  }

  static rehydrate(value: string): UserEmail {
    return new UserEmail(value);
  }
}
