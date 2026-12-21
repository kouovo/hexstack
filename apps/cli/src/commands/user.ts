import { createCallContext } from "@app/common/context";
import { parseUserEmail, parseUserRole } from "@app/identity";
import { Result } from "better-result";
import { Command, Option } from "clipanion";

import { AppCommand } from "../base-command";

/** CLI operators act as a local admin; every use case still passes the application-layer authorization check. */
const operatorContext = createCallContext({
  requestId: "cli",
  principal: { userId: "cli-operator", sessionId: "cli", role: "admin" },
});

/** Provisions the first admin / recovers after demoting the last one. */
export class UserRoleCliCommand extends AppCommand {
  static override paths = [["user", "role"]];
  static override usage = Command.Usage({ description: "Assign a user's role (admin, member, viewer); requires operator access" });

  email = Option.String({ name: "email" });
  role = Option.String({ name: "role" });

  async execute(): Promise<number> {
    // Validate before bootstrapping dependencies or making any changes.
    const email = parseUserEmail(this.email);
    if (Result.isError(email)) return this.fail(email.error.message);
    const role = parseUserRole(this.role);
    if (Result.isError(role)) return this.fail(role.error.message);

    const identity = await this.context.services.getIdentityApp();
    const found = await identity.listUsers(operatorContext, { email: email.value, limit: 1 });
    if (Result.isError(found)) return this.fail("Failed to list users");
    const user = found.value.users[0];
    if (!user) return this.fail("No account with this email; sign up first");

    const result = await identity.assignRole(operatorContext, { userId: user.id, role: role.value });
    if (Result.isError(result)) return this.fail(result.error.message);
    this.write(result.value);
    return 0;
  }
}

export const userCliCommands = [UserRoleCliCommand];
