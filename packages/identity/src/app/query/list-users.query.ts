import { defineQuery, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { singleton } from "@app/common/di";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type UserReader, injectUserReader } from "../../adapters/user.reader";
import { UserEmail, userEmailSchema } from "../../domain/user/user-email.value-object";
import type { UserDTO } from "../user.dto";

/** Wire schema used by the RPC port; `partial()` lets callers omit fields. */
export const listUsersInput = z.object({
  email: userEmailSchema.optional(),
  limit: z.number().int().min(1).max(100).default(50),
});

/** Parsed query payload: the optional email is a value object when present. */
export const listUsersQuery = listUsersInput.transform((input) => ({
  ...(input.email === undefined ? {} : { email: UserEmail.rehydrate(input.email) }),
  limit: input.limit,
}));

/** Lists users, newest-first by created_at/id, optionally filtered by exact email. */
export const ListUsersQuery = defineQuery("user.list", listUsersQuery, { permissions: { user: ["list"] } }).returns<
  Result<UserDTO[], never>
>();
export type ListUsersQuery = RequestPayload<typeof ListUsersQuery>;

@singleton()
export class ListUsersQueryHandler implements RequestHandler<typeof ListUsersQuery> {
  constructor(@injectUserReader() private readonly users: UserReader) {}

  async execute(query: ListUsersQuery): Promise<Result<UserDTO[], never>> {
    const users = await this.users.list({
      ...(query.email === undefined ? {} : { email: query.email.value }),
      limit: query.limit,
    });
    return Result.ok(users);
  }
}
