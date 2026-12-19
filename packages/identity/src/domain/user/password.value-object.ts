import { ValueObject } from "@app/common/ddd";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { PasswordPolicyViolationError } from "./user.errors";

/** Policy for new passwords; no composition rules on purpose. Invalid input is rejected, never trimmed. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 100;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`)
  .regex(/^[\x20-\x7E]*$/, "Password may only contain printable ASCII characters")
  .refine((value) => value.trim() === value, "Password must not start or end with a space");

/** Lives only between the request and hashing; toJSON/toString are redacted. */
export class Password extends ValueObject<string> {
  private constructor(value: string) {
    super(value);
  }

  /** Returns the first policy violation as Err. */
  static parse(value: string): Result<Password, PasswordPolicyViolationError> {
    const result = passwordSchema.safeParse(value);
    if (!result.success) {
      return Result.err(new PasswordPolicyViolationError({ rule: result.error.issues[0]?.message ?? "Password is invalid" }));
    }
    return Result.ok(new Password(result.data));
  }

  /** Trusted constructor for a value that already passed {@link passwordSchema} (command boundary). */
  static rehydrate(value: string): Password {
    return new Password(value);
  }

  /** Only the PasswordHasher should read this. */
  reveal(): string {
    return this.state;
  }

  override toString(): string {
    return "[redacted password]";
  }

  toJSON(): string {
    return "[redacted password]";
  }
}
