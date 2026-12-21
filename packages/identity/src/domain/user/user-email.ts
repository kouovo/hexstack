import { z } from "@app/common/zod";
import { Result } from "better-result";

import { UserEmailInvalidError } from "./user.errors";

/** Trimmed and lower-cased so the unique index and look-ups agree. */
export const userEmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

export type UserEmail = string & { readonly __brand: "UserEmail" };

export function parseUserEmail(raw: string): Result<UserEmail, UserEmailInvalidError> {
  const result = userEmailSchema.safeParse(raw);
  return result.success ? Result.ok(result.data as UserEmail) : Result.err(new UserEmailInvalidError());
}

/** Trusted constructor for values already validated at a boundary or read from storage. */
export function asUserEmail(value: string): UserEmail {
  return value as UserEmail;
}
