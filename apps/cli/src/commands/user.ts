import { requestContextStorage, type RequestPrincipal } from "@app/common/context";
import { MEDIATOR, type Mediator } from "@app/common/cqrs";
import { AssignRoleCommand, ListUsersQuery, UserEmail, UserRole } from "@app/identity";
import { Result } from "better-result";
import { Command, Option } from "clipanion";

import { AppCommand } from "../base-command";

/** CLI operators act as a local admin; every use case still passes the application-layer authorization check. */
const operatorPrincipal: RequestPrincipal = { userId: "cli-operator", sessionId: "cli", role: "admin" };
const asOperator = <T>(run: () => Promise<T>): Promise<T> =>
  requestContextStorage.run({ requestId: "cli", principal: operatorPrincipal }, run);

/** Provisions the first admin / recovers after demoting the last one. */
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

    const mediator = await this.context.services.resolve<Mediator>(MEDIATOR);
    const found = await asOperator(() => mediator.query(ListUsersQuery, { email: email.value.value, limit: 1 }));
    if (Result.isError(found)) return this.fail("Failed to list users");
    const user = found.value.users[0];
    if (!user) return this.fail("No account with this email; sign up first");

    const result = await asOperator(() => mediator.execute(AssignRoleCommand, { userId: user.id, role: role.value }));
    if (Result.isError(result)) return this.fail(result.error.message);
    this.write(result.value);
    return 0;
  }
}

export const userCliCommands = [UserRoleCliCommand];
