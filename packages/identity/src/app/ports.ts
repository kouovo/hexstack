import type { TxToken } from "@app/common/cqrs";
import type { Cursor } from "@app/common/pagination";
import type { Result } from "better-result";

import type { Session } from "../domain/session/session";
import type { Password } from "../domain/user/password";
import type { PasswordHash } from "../domain/user/password-hash";
import type { User } from "../domain/user/user";
import type { UserEmail } from "../domain/user/user-email";
import type { UserId } from "../domain/user/user-id";
import type { EmailAlreadyRegisteredError } from "../domain/user/user.errors";
import type { UserDTO, UserPage } from "./user.dto";

/** Write-side persistence port for users. Mutations take an explicit TxToken. */
export interface UserStore {
  findById(tx: TxToken, id: UserId): Promise<User | undefined>;
  findByEmail(email: UserEmail, tx?: TxToken): Promise<User | undefined>;
  /** Err(EmailAlreadyRegisteredError) when a racing sign-up hits the unique email index. */
  insert(tx: TxToken, user: User): Promise<Result<void, EmailAlreadyRegisteredError>>;
  update(tx: TxToken, user: User): Promise<void>;
}

export type ListUsersFilter = {
  readonly email?: string;
  readonly limit: number;
  readonly cursor?: Cursor;
};

/** Query-side read model port: never selects password_hash. */
export interface UserReader {
  /** Oldest first by `(created_at, id)`, optionally filtered by exact email. */
  list(filter: ListUsersFilter): Promise<UserPage>;
  findById(userId: string): Promise<UserDTO | undefined>;
}

/** Persistence port for sessions; `insert` optionally joins the caller's transaction (e.g. sign-up). */
export interface SessionStore {
  findById(id: string): Promise<Session | undefined>;
  insert(session: Session, tx?: TxToken): Promise<void>;
  update(session: Session): Promise<void>;
  delete(id: string): Promise<void>;
  deleteByUserId(userId: UserId): Promise<void>;
  /** Returns how many rows were removed. */
  deleteExpired(now: Date): Promise<number>;
}

export interface PasswordHasher {
  hash(password: Password): Promise<PasswordHash>;
  verify(hash: PasswordHash, candidate: string): Promise<boolean>;
}
