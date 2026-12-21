import { type TransactionManager, injectTransactionManager } from "@app/common/db";
import { inject, singleton } from "@app/common/di";

import type { UserDTO } from "../app/user.dto";
import { roleSchema } from "../domain/rbac/permissions";
import { USER_TABLE, type IdentityDatabase } from "./identity.database";

export type ListUsersFilter = {
  email?: string;
  limit: number;
};

export interface UserReader {
  /** Oldest first by created_at/id, optionally filtered by exact email. */
  list(filter: ListUsersFilter): Promise<UserDTO[]>;
  findById(userId: string): Promise<UserDTO | undefined>;
}

export const USER_READER = Symbol.for("USER_READER");
export const injectUserReader = () => inject(USER_READER);

type UserReadRow = {
  id: string;
  email: string;
  role: string;
  created_at: Date | string;
};

const toUserDTO = (row: UserReadRow): UserDTO => ({
  id: row.id,
  email: row.email,
  role: roleSchema.parse(row.role),
  createdAt: new Date(row.created_at).toISOString(),
});

@singleton()
export class KyselyUserReader implements UserReader {
  constructor(@injectTransactionManager() private readonly transactions: TransactionManager) {}

  async list({ email, limit }: ListUsersFilter): Promise<UserDTO[]> {
    const base = this.transactions
      .getExecutor<IdentityDatabase>()
      .selectFrom(USER_TABLE)
      .select(["id", "email", "role", "created_at"])
      .orderBy("created_at", "asc")
      .orderBy("id", "asc")
      .limit(limit);
    const query = email === undefined ? base : base.where("email", "=", email);
    const rows = (await query.execute()) as unknown as UserReadRow[];
    return rows.map(toUserDTO);
  }

  async findById(userId: string): Promise<UserDTO | undefined> {
    const row = await this.transactions
      .getExecutor<IdentityDatabase>()
      .selectFrom(USER_TABLE)
      .select(["id", "email", "role", "created_at"])
      .where("id", "=", userId)
      .executeTakeFirst();
    return row ? toUserDTO(row as unknown as UserReadRow) : undefined;
  }
}
