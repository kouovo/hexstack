import { type ApplicationTransactionPort, injectApplicationTransaction } from "@app/common/cqrs";
import { defineCommand, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { singleton } from "@app/common/di";
import { NotFoundError } from "@app/common/errors";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type UserRepository, injectUserRepo } from "../../adapters/user.repository";
import { roleSchema } from "../../domain/rbac/permissions";
import { UserIdSpecification } from "../../domain/user/specs/user-id.specification";
import { UserId, userIdSchema } from "../../domain/user/user-id.value-object";
import { UserRole } from "../../domain/user/user-role.value-object";
import type { UserDTO } from "../user.dto";
import { toUserDTO } from "../user.mapper";

/** Wire schema used by the RPC port. */
export const assignRoleInput = z.object({
  userId: userIdSchema,
  role: roleSchema,
});

/** Parsed command payload: user id and role value objects come from the input schema. */
export const assignRoleCommand = assignRoleInput.transform((input) => ({
  userId: UserId.rehydrate(input.userId),
  role: UserRole.rehydrate(input.role),
}));

export const AssignRoleCommand = defineCommand("user.assign-role", assignRoleCommand, { permissions: { user: ["assignRole"] } }).returns<
  Result<UserDTO, NotFoundError>
>();
export type AssignRoleCommand = RequestPayload<typeof AssignRoleCommand>;

/** Takes effect on the user's next request: the role is read from the user row, not the session. */
/** Returns Err(NotFoundError) when no user has the id. */
@singleton()
export class AssignRoleCommandHandler implements RequestHandler<typeof AssignRoleCommand> {
  constructor(
    @injectUserRepo() private readonly userRepo: UserRepository,
    @injectApplicationTransaction() private readonly transaction: ApplicationTransactionPort,
  ) {}

  async execute(command: AssignRoleCommand): Promise<Result<UserDTO, NotFoundError>> {
    const result = await this.transaction.run(async () => {
      const user = await this.userRepo.findOne(new UserIdSpecification(command.userId));
      if (!user) return Result.err(new NotFoundError(`User ${command.userId.value} not found`));
      if (user.changeRole(command.role)) await this.userRepo.update(user);
      return Result.ok(user);
    });
    return result.map(toUserDTO);
  }
}
