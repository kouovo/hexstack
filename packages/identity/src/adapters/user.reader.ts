import { type TransactionManager, injectTransactionManager } from "@app/common/db";
import { inject, singleton } from "@app/common/di";
import { type Cursor, pageOf } from "@app/common/pagination";
import { sql } from "kysely";

import type { UserDTO, UserPage } from "../app/user.dto";
import { roleSchema } from "../domain/rbac/permissions";
import { USER_TABLE, type IdentityDatabase } from "./identity.database";

export type ListUsersFilter = {
  email?: string;
  limit: number;
  cursor?: Cursor;
};

export interface UserReader {
  /** Oldest first by `(created_at, id)`, optionally filtered by exact email. */
  list(filter: ListUsersFilter): Promise<UserPage>;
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

  async list({ email, limit, cursor }: ListUsersFilter): Promise<UserPage> {
    const base = this.transactions
      .getExecutor<IdentityDatabase>()
      .selectFrom(USER_TABLE)
      .select(["id", "email", "role", "created_at"])
      .orderBy("created_at", "asc")
      .orderBy("id", "asc")
      .limit(limit + 1);
    const filtered = email === undefined ? base : base.where("email", "=", email);
    // Keyset pagination: continue strictly after the full ordering tuple of the previous page's last row.
    const query =
      cursor === undefined
        ? filtered
        : filtered.where(sql<boolean>`(created_at, id) > (${cursor.createdAt}::timestamptz, ${cursor.id}::text)`);
    const rows = (await query.execute()) as unknown as UserReadRow[];
    const page = pageOf(rows, limit, (row) => ({ createdAt: new Date(row.created_at).toISOString(), id: row.id }));
    return { users: page.items.map(toUserDTO), nextCursor: page.nextCursor };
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
