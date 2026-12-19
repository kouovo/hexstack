import { ValueObject } from "@app/common/ddd";
import { Result } from "better-result";

import { type Permissions, roleHasPermissions, roleSchema, type RoleValue } from "../rbac/permissions";
import { UserRoleInvalidError } from "./user.errors";

export class UserRole extends ValueObject<RoleValue> {
  private constructor(value: RoleValue) {
    super(value);
  }

  get value(): RoleValue {
    return this.state;
  }
  override toString(): string {
    return this.state;
  }
  toJSON(): RoleValue {
    return this.state;
  }

  static create(value: string): Result<UserRole, UserRoleInvalidError> {
    const parsed = roleSchema.safeParse(value);
    return parsed.success ? Result.ok(new UserRole(parsed.data)) : Result.err(new UserRoleInvalidError(value));
  }

  /** Role given to every new sign-up. Promote with the CLI (`user role`) or `user.assignRole`. */
  static default(): UserRole {
    return new UserRole("member");
  }

  /** Trusted constructor for an already-parsed role (persisted rows, boundary parsers); does not re-validate. */
  static rehydrate(value: RoleValue): UserRole {
    return new UserRole(value);
  }

  can(required: Permissions): boolean {
    return roleHasPermissions(this.value, required);
  }
}
