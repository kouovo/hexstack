import { asPasswordHash, revealPasswordHash } from "../domain/user/password-hash";
import type { User } from "../domain/user/user";
import { asUserEmail } from "../domain/user/user-email";
import { asUserId } from "../domain/user/user-id";
import { parseUserRole } from "../domain/user/user-role";
import type { UserDTO } from "./user.dto";

/** Stored shape of a user row. */
export interface UserRecord {
  readonly id: string;
  readonly email: string;
  readonly password_hash: string;
  readonly role: string;
  readonly created_at: Date;
  readonly updated_at: Date;
}

const toDate = (value: Date | string): Date => new Date(value);

export function rowToUser(record: UserRecord): User {
  return {
    id: asUserId(record.id),
    email: asUserEmail(record.email),
    passwordHash: asPasswordHash(record.password_hash),
    role: parseUserRole(record.role).unwrap("Stored user role must be a known role"),
    createdAt: toDate(record.created_at),
    updatedAt: toDate(record.updated_at),
  };
}

export function userToRow(user: User): UserRecord {
  return {
    id: user.id,
    email: user.email,
    password_hash: revealPasswordHash(user.passwordHash),
    role: user.role,
    created_at: user.createdAt,
    updated_at: user.updatedAt,
  };
}

export function toUserDTO(user: User): UserDTO {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}
