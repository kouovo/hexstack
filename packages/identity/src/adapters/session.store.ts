import { unwrapKyselyTx, type SqlQueryBuilder } from "@app/common/db";
import type { Kysely } from "kysely";

import type { SessionStore } from "../app/ports";
import { rowToSession, sessionToRow } from "../app/session.mapper";
import { isSessionExpired, type Session } from "../domain/session/session";
import { SESSION_TABLE, type IdentityDatabase } from "./identity.database";

/** Kysely implementation of SessionStore; `insert` optionally joins a caller's transaction. */
export function createKyselySessionStore(db: SqlQueryBuilder): SessionStore {
  const typedDb = db as Kysely<IdentityDatabase>;

  return {
    async findById(id) {
      const row = await typedDb.selectFrom(SESSION_TABLE).selectAll().where("id", "=", id).executeTakeFirst();
      return row ? rowToSession(row) : undefined;
    },

    async insert(session, tx) {
      const executor = tx ? unwrapKyselyTx<IdentityDatabase>(tx) : typedDb;
      await executor.insertInto(SESSION_TABLE).values(sessionToRow(session)).execute();
    },

    async update(session) {
      await typedDb
        .updateTable(SESSION_TABLE)
        .set({ expires_at: session.expiresAt, refreshed_at: session.refreshedAt })
        .where("id", "=", session.id)
        .execute();
    },

    async delete(id) {
      await typedDb.deleteFrom(SESSION_TABLE).where("id", "=", id).execute();
    },

    async deleteByUserId(userId) {
      await typedDb.deleteFrom(SESSION_TABLE).where("user_id", "=", userId).execute();
    },

    async deleteExpired(now) {
      const result = await typedDb.deleteFrom(SESSION_TABLE).where("expires_at", "<=", now).executeTakeFirst();
      return Number(result.numDeletedRows);
    },
  };
}

export interface MemorySessionStore extends SessionStore {
  readonly rows: Map<string, Session>;
}

/** In-memory SessionStore for unit and contract tests. */
export function createMemorySessionStore(): MemorySessionStore {
  const rows = new Map<string, Session>();

  return {
    rows,
    async findById(id) {
      return rows.get(id);
    },
    async insert(session) {
      rows.set(session.id, session);
    },
    async update(session) {
      rows.set(session.id, session);
    },
    async delete(id) {
      rows.delete(id);
    },
    async deleteByUserId(userId) {
      for (const [id, session] of rows) {
        if (session.userId === userId) rows.delete(id);
      }
    },
    async deleteExpired(now) {
      let deleted = 0;
      for (const [id, session] of rows) {
        if (isSessionExpired(session, now)) {
          rows.delete(id);
          deleted++;
        }
      }
      return deleted;
    },
  };
}
