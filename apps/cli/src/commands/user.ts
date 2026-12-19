import { MEDIATOR, type Mediator } from "@app/common/cqrs";
import { AssignRoleCommand, type UserRepository, USER_REPO } from "@app/identity";
import { UserEmail, UserEmailSpecification, UserRole } from "@app/identity";
import { Result } from "better-result";
import { Command, Option } from "clipanion";

import { AppCommand } from "../base-command";

/** Provisions the first admin / recovers after demoting the last one. Running the CLI already implies operator access. */
export class UserRoleCliCommand extends AppCommand {
  static override paths = [["user", "role"]];
  static override usage = Command.Usage({ description: "Assign a user's role (admin, member, viewer); requires operator access" });

  email = Option.String({ name: "email" });
  role = Option.String({ name: "role" });

  async execute(): Promise<number> {
    // Validate before bootstrapping dependencies or making any changes.
    const email = UserEmail.create(this.email);
    if (Result.isError(email)) return this.fail(email.error.message);
    const roleResult = UserRole.create(this.role);
    if (Result.isError(roleResult)) return this.fail(roleResult.error.message);
    const role = roleResult.value;

    const users = await this.context.services.resolve<UserRepository>(USER_REPO);
    const user = await users.findOne(new UserEmailSpecification(email.value));
    if (!user) return this.fail("No account with this email; sign up first");

    const mediator = await this.context.services.resolve<Mediator>(MEDIATOR);
    const result = await mediator.execute(AssignRoleCommand, { userId: user.id.value, role: role.value });
    if (Result.isError(result)) return this.fail(result.error.message);
    this.write(result.value);
    return 0;
  }
}

export const userCliCommands = [UserRoleCliCommand];
