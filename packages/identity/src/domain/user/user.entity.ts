import { AggregateRoot, type EntityState } from "@app/common/ddd";

import { UserRoleChangedEvent } from "./events/user-role-changed.event";
import { UserSignedUpEvent } from "./events/user-signed-up.event";
import type { PasswordHash } from "./password-hash.value-object";
import type { UserEmail } from "./user-email.value-object";
import { UserId } from "./user-id.value-object";
import { UserRole } from "./user-role.value-object";

export interface UserState extends EntityState<UserId> {
  email: UserEmail;
  /** Never leaves the server. */
  passwordHash: PasswordHash;
  role: UserRole;
  createdAt: Date;
  updatedAt: Date;
}

export class UserEntity extends AggregateRoot<UserState> {
  get email(): UserEmail {
    return this.state.email;
  }

  get passwordHash(): PasswordHash {
    return this.state.passwordHash;
  }

  get role(): UserRole {
    return this.state.role;
  }

  get createdAt(): Date {
    return this.state.createdAt;
  }

  get updatedAt(): Date {
    return this.state.updatedAt;
  }

  /** Creates a member account; the caller supplies the parsed email and hashed password. */
  static signUp(email: UserEmail, passwordHash: PasswordHash, at = new Date()): UserEntity {
    const user = new UserEntity({
      id: UserId.generate(),
      email,
      passwordHash,
      role: UserRole.default(),
      createdAt: at,
      updatedAt: at,
    });
    user.addDomainEvent(UserSignedUpEvent, { userId: user.id.value, email: user.email.value });
    return user;
  }

  static rehydrate(state: UserState): UserEntity {
    return new UserEntity({ ...state });
  }

  changePasswordHash(passwordHash: PasswordHash, at = new Date()): void {
    this.state.passwordHash = passwordHash;
    this.state.updatedAt = at;
  }

  /** False (and no event) when the role is unchanged. */
  changeRole(role: UserRole, at = new Date()): boolean {
    if (role.equals(this.state.role)) return false;
    const previousRole = this.state.role.value;
    this.state.role = role;
    this.state.updatedAt = at;
    this.addDomainEvent(UserRoleChangedEvent, { userId: this.id.value, previousRole, role: role.value });
    return true;
  }
}
