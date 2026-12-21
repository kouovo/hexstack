import { generateId } from "@app/common/ddd";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { UserIdRequiredError } from "./user.errors";

export const userIdSchema = z.string().trim().min(1);

export type UserId = string & { readonly __brand: "UserId" };

export function parseUserId(raw: string): Result<UserId, UserIdRequiredError> {
  const result = userIdSchema.safeParse(raw);
  return result.success ? Result.ok(result.data as UserId) : Result.err(new UserIdRequiredError());
}

export function generateUserId(): UserId {
  return generateId("usr") as UserId;
}

/** Trusted constructor for values already validated at a boundary or read from storage. */
export function asUserId(value: string): UserId {
  return value.trim() as UserId;
}
