import { createDomainEvent } from "@app/common/ddd";
import type { EventItem } from "@millstream/cqrs";

import { UserRoleChangedEvent } from "./events/user-role-changed.event";
import { UserSignedUpEvent } from "./events/user-signed-up.event";
import type { PasswordHash } from "./password-hash";
import type { UserEmail } from "./user-email";
import { generateUserId, type UserId } from "./user-id";
import { DEFAULT_USER_ROLE, type UserRole } from "./user-role";

export type User = {
  readonly id: UserId;
  readonly email: UserEmail;
  /** Never leaves the server. */
  readonly passwordHash: PasswordHash;
  readonly role: UserRole;
  readonly createdAt: Date;
  readonly updatedAt: Date;
};

/** Creates a member account and returns it with UserSignedUpEvent. */
export function signUpUser(
  email: UserEmail,
  passwordHash: PasswordHash,
  options: { readonly id?: UserId; readonly at?: Date } = {},
): { readonly user: User; readonly events: readonly EventItem[] } {
  const id = options.id ?? generateUserId();
  const at = options.at ?? new Date();
  const user: User = {
    id,
    email,
    passwordHash,
    role: DEFAULT_USER_ROLE,
    createdAt: at,
    updatedAt: at,
  };
  return {
    user,
    events: [createDomainEvent(UserSignedUpEvent, { userId: id, email })],
  };
}

export function changeUserPasswordHash(user: User, passwordHash: PasswordHash, at = new Date()): User {
  return { ...user, passwordHash, updatedAt: at };
}

/** Returns `changed: false` and no events when the role is unchanged. */
export function changeUserRole(
  user: User,
  role: UserRole,
  at = new Date(),
): { readonly user: User; readonly changed: boolean; readonly events: readonly EventItem[] } {
  if (user.role === role) {
    return { user, changed: false, events: [] };
  }
  const next: User = { ...user, role, updatedAt: at };
  return {
    user: next,
    changed: true,
    events: [createDomainEvent(UserRoleChangedEvent, { userId: user.id, previousRole: user.role, role })],
  };
}
