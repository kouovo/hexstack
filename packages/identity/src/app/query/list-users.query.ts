import { defineQuery, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { singleton } from "@app/common/di";
import { type Cursor, cursorInputSchema, decodeCursor } from "@app/common/pagination";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type UserReader, injectUserReader } from "../../adapters/user.reader";
import { UserEmail, userEmailSchema } from "../../domain/user/user-email.value-object";
import type { UserPage } from "../user.dto";

/** Wire schema used by the RPC port; `partial()` lets callers omit fields. */
export const listUsersInput = z.object({
  email: userEmailSchema.optional(),
  limit: z.number().int().min(1).max(100).default(50),
  cursor: cursorInputSchema.optional(),
});

/** Parsed query payload: optional email is a value object and the cursor is its decoded ordering tuple. */
export const listUsersQuery = listUsersInput.transform((input, ctx) => {
  let cursor: Cursor | undefined;
  if (input.cursor !== undefined) {
    cursor = decodeCursor(input.cursor);
    if (cursor === undefined) {
      ctx.addIssue({ code: "custom", path: ["cursor"], message: "Invalid cursor" });
      return z.NEVER;
    }
  }
  return {
    ...(input.email === undefined ? {} : { email: UserEmail.rehydrate(input.email) }),
    limit: input.limit,
    ...(cursor === undefined ? {} : { cursor }),
  };
});

/** Lists users oldest-first by `(created_at, id)` as a keyset page, optionally filtered by exact email. */
export const ListUsersQuery = defineQuery("user.list", listUsersQuery, { permissions: { user: ["list"] } }).returns<
  Result<UserPage, never>
>();
export type ListUsersQuery = RequestPayload<typeof ListUsersQuery>;

@singleton()
export class ListUsersQueryHandler implements RequestHandler<typeof ListUsersQuery> {
  constructor(@injectUserReader() private readonly users: UserReader) {}

  async execute(query: ListUsersQuery): Promise<Result<UserPage, never>> {
    const page = await this.users.list({
      ...(query.email === undefined ? {} : { email: query.email.value }),
      limit: query.limit,
      ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    });
    return Result.ok(page);
  }
}
