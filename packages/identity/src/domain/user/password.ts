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

const passwordSecret = Symbol("password");

/** Lives only between the request and hashing; Symbol-keyed so logs and JSON never serialize it. */
export type Password = {
  readonly [passwordSecret]: string;
  toString(): string;
  toJSON(): string;
};

function sealPassword(value: string): Password {
  return Object.freeze({
    [passwordSecret]: value,
    toString: () => "[redacted password]",
    toJSON: () => "[redacted password]",
  });
}

export function parsePassword(raw: string): Result<Password, PasswordPolicyViolationError> {
  const result = passwordSchema.safeParse(raw);
  if (!result.success) {
    return Result.err(new PasswordPolicyViolationError({ rule: result.error.issues[0]?.message ?? "Password is invalid" }));
  }
  return Result.ok(sealPassword(result.data));
}

/** Trusted constructor for a value that already passed {@link passwordSchema}. */
export function asPassword(value: string): Password {
  return sealPassword(value);
}

/** Only the PasswordHasher should read this. */
export function revealPassword(password: Password): string {
  return password[passwordSecret];
}
