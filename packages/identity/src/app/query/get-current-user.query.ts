import { type AuthorizationPolicy, injectAuthorizationPolicy } from "@app/common/auth";
import { defineQuery, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { singleton } from "@app/common/di";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type UserReader, injectUserReader } from "../../adapters/user.reader";
import { SessionUserMissingError } from "../../domain/auth.errors";
import { UserId, userIdSchema } from "../../domain/user/user-id.value-object";
import type { CurrentUserDTO } from "../auth.dto";

const getCurrentUserCommand = z.object({ userId: userIdSchema }).transform((input) => ({
  userId: UserId.rehydrate(input.userId),
}));

/** Returns the signed-in user and their effective permissions; Err(SessionUserMissingError) when deleted. */
export const GetCurrentUserQuery = defineQuery("auth.current-user", getCurrentUserCommand, { permissions: {} }).returns<
  Result<CurrentUserDTO, SessionUserMissingError>
>();
export type GetCurrentUserQuery = RequestPayload<typeof GetCurrentUserQuery>;

/** The signed-in user plus their effective permissions, so clients can hide what they cannot do. */
@singleton()
export class GetCurrentUserQueryHandler implements RequestHandler<typeof GetCurrentUserQuery> {
  constructor(
    @injectUserReader() private readonly users: UserReader,
    @injectAuthorizationPolicy() private readonly authorization: AuthorizationPolicy,
  ) {}

  async execute(query: GetCurrentUserQuery): Promise<Result<CurrentUserDTO, SessionUserMissingError>> {
    const user = await this.users.findById(query.userId.value);
    if (!user) return Result.err(new SessionUserMissingError({ userId: query.userId.value }));
    return Result.ok({ user, permissions: this.authorization.effectivePermissions(user.role) });
  }
}
