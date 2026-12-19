import { defineQuery, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { specificationBuilder } from "@app/common/ddd";
import { singleton } from "@app/common/di";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type UserRepository, injectUserRepo } from "../../adapters/user.repository";
import { UserEmailSpecification } from "../../domain/user/specs/user-email.specification";
import { UserEmail, userEmailSchema } from "../../domain/user/user-email.value-object";
import type { UserEntity } from "../../domain/user/user.entity";
import type { UserSpecVisitor } from "../../domain/user/user.type";
import type { UserDTO } from "../user.dto";
import { toUserDTO } from "../user.mapper";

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
export const ListUsersQuery = defineQuery("user.list", listUsersQuery).returns<Result<UserDTO[], never>>();
export type ListUsersQuery = RequestPayload<typeof ListUsersQuery>;

@singleton()
export class ListUsersQueryHandler implements RequestHandler<typeof ListUsersQuery> {
  constructor(@injectUserRepo() private readonly userRepo: UserRepository) {}

  async execute(query: ListUsersQuery): Promise<Result<UserDTO[], never>> {
    const spec = specificationBuilder<UserEntity, UserSpecVisitor>().addValue(query.email, UserEmailSpecification).build();
    const users = await this.userRepo.find(spec, { limit: query.limit });
    return Result.ok(users.map(toUserDTO));
  }
}
