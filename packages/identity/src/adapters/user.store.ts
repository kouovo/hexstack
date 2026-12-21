import { unwrapKyselyTx, type SqlQueryBuilder } from "@app/common/db";
import { Result } from "better-result";
import type { Kysely } from "kysely";

import type { UserStore } from "../app/ports";
import { rowToUser, userToRow } from "../app/user.mapper";
import type { User } from "../domain/user/user";
import { EmailAlreadyRegisteredError } from "../domain/user/user.errors";
import { USER_TABLE, type IdentityDatabase } from "./identity.database";

const UNIQUE_VIOLATION = "23505";

/** Kysely implementation of UserStore; mutations unwrap the explicit TxToken. */
export function createKyselyUserStore(db: SqlQueryBuilder): UserStore {
  const typedDb = db as Kysely<IdentityDatabase>;

  return {
    async findById(tx, id) {
      const row = await unwrapKyselyTx<IdentityDatabase>(tx).selectFrom(USER_TABLE).selectAll().where("id", "=", id).executeTakeFirst();
      return row ? rowToUser(row) : undefined;
    },

    async findByEmail(email, tx) {
      const executor = tx ? unwrapKyselyTx<IdentityDatabase>(tx) : typedDb;
      const row = await executor.selectFrom(USER_TABLE).selectAll().where("email", "=", email).executeTakeFirst();
      return row ? rowToUser(row) : undefined;
    },

    async insert(tx, user) {
      try {
        await unwrapKyselyTx<IdentityDatabase>(tx).insertInto(USER_TABLE).values(userToRow(user)).execute();
        return Result.ok();
      } catch (cause) {
        // Only translate the expected unique violation; preserve unexpected errors unchanged.
        if ((cause as { code?: string } | null)?.code === UNIQUE_VIOLATION) {
          return Result.err(new EmailAlreadyRegisteredError({ detectedBy: "unique-constraint", cause }));
        }
        throw cause;
      }
    },

    async update(tx, user) {
      const values = userToRow(user);
      await unwrapKyselyTx<IdentityDatabase>(tx)
        .updateTable(USER_TABLE)
        .set({ email: values.email, password_hash: values.password_hash, role: values.role, updated_at: values.updated_at })
        .where("id", "=", user.id)
        .execute();
    },
  };
}

export interface MemoryUserStore extends UserStore {
  readonly rows: Map<string, User>;
}

/** In-memory UserStore implementing the same unique-email contract as SQL. */
export function createMemoryUserStore(initial: readonly User[] = []): MemoryUserStore {
  const rows = new Map<string, User>(initial.map((user) => [user.id, user]));

  return {
    rows,
    async findById(_tx, id) {
      return rows.get(id);
    },
    async findByEmail(email) {
      return [...rows.values()].find((user) => user.email === email);
    },
    async insert(_tx, user) {
      if ([...rows.values()].some((existing) => existing.email === user.email)) {
        return Result.err(new EmailAlreadyRegisteredError({ detectedBy: "unique-constraint" }));
      }
      rows.set(user.id, user);
      return Result.ok();
    },
    async update(_tx, user) {
      rows.set(user.id, user);
    },
  };
}
