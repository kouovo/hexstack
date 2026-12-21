import type { SqlQueryBuilder } from "@app/common/db";
import { pageOf } from "@app/common/pagination";
import { sql, type Kysely } from "kysely";

import type { ListUsersFilter, UserReader } from "../app/ports";
import type { UserDTO } from "../app/user.dto";
import { toUserDTO as domainToUserDTO } from "../app/user.mapper";
import { roleSchema } from "../domain/rbac/permissions";
import type { User } from "../domain/user/user";
import { USER_TABLE, type IdentityDatabase } from "./identity.database";

type UserReadRow = {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly created_at: Date | string;
};

const rowToUserDTO = (row: UserReadRow): UserDTO => ({
  id: row.id,
  email: row.email,
  role: roleSchema.parse(row.role),
  createdAt: new Date(row.created_at).toISOString(),
});

/** Kysely implementation of UserReader; selects only public columns and never loads password_hash. */
export function createKyselyUserReader(db: SqlQueryBuilder): UserReader {
  const typedDb = db as Kysely<IdentityDatabase>;

  return {
    async list({ email, limit, cursor }: ListUsersFilter) {
      const base = typedDb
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
      return { users: page.items.map(rowToUserDTO), nextCursor: page.nextCursor };
    },

    async findById(userId: string): Promise<UserDTO | undefined> {
      const row = await typedDb
        .selectFrom(USER_TABLE)
        .select(["id", "email", "role", "created_at"])
        .where("id", "=", userId)
        .executeTakeFirst();
      return row ? rowToUserDTO(row as unknown as UserReadRow) : undefined;
    },
  };
}

/** In-memory UserReader for unit and contract tests, using the same ordering and keyset cursor semantics. */
export function createMemoryUserReader(getUsers: () => Iterable<User>): UserReader {
  return {
    async list({ email, limit, cursor }: ListUsersFilter) {
      const rows = [...getUsers()]
        .filter((user) => email === undefined || user.email === email)
        .map(domainToUserDTO)
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .filter(
          (user) =>
            cursor === undefined || user.createdAt > cursor.createdAt || (user.createdAt === cursor.createdAt && user.id > cursor.id),
        );
      const page = pageOf(rows, limit, (user) => ({ createdAt: user.createdAt, id: user.id }));
      return { users: page.items, nextCursor: page.nextCursor };
    },

    async findById(userId: string) {
      for (const user of getUsers()) {
        if (user.id === userId) return domainToUserDTO(user);
      }
      return undefined;
    },
  };
}
