import { defineQuery, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { singleton } from "@app/common/di";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type UserRepository, injectUserRepo } from "../../adapters/user.repository";
import { SessionUserMissingError } from "../../domain/auth.errors";
import { rolePermissions } from "../../domain/rbac/permissions";
import { UserIdSpecification } from "../../domain/user/specs/user-id.specification";
import { UserId, userIdSchema } from "../../domain/user/user-id.value-object";
import type { CurrentUserDTO } from "../auth.dto";
import { toUserDTO } from "../user.mapper";

const getCurrentUserCommand = z.object({ userId: userIdSchema }).transform((input) => ({
  userId: UserId.rehydrate(input.userId),
}));

/** Returns the signed-in user and their effective permissions; Err(SessionUserMissingError) when deleted. */
export const GetCurrentUserQuery = defineQuery("auth.current-user", getCurrentUserCommand).returns<
  Result<CurrentUserDTO, SessionUserMissingError>
>();
export type GetCurrentUserQuery = RequestPayload<typeof GetCurrentUserQuery>;

/** The signed-in user plus their effective permissions, so clients can hide what they cannot do. */
@singleton()
export class GetCurrentUserQueryHandler implements RequestHandler<typeof GetCurrentUserQuery> {
  constructor(@injectUserRepo() private readonly users: UserRepository) {}

  async execute(query: GetCurrentUserQuery): Promise<Result<CurrentUserDTO, SessionUserMissingError>> {
    const user = await this.users.findOne(new UserIdSpecification(query.userId));
    if (!user) return Result.err(new SessionUserMissingError({ userId: query.userId.value }));
    return Result.ok({ user: toUserDTO(user), permissions: rolePermissions[user.role.value] });
  }
}
