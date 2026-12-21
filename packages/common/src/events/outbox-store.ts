import { sql, type Kysely, type Transaction } from "kysely";

import type { TxToken } from "../cqrs/tx";
import { unwrapKyselyTx } from "../db/tx";
import type { IntegrationEventItem } from "../ddd/events";

/** Plain SQL outbox table created by migration 0004_outbox_events.sql (outside the `app_` Drizzle prefix). */
export const OUTBOX_TABLE = "outbox_events";

export interface OutboxRow {
  readonly id: string;
  readonly event_id: string;
  readonly event_name: string;
  readonly payload: unknown;
  readonly correlation_id: string | null;
  readonly created_at: Date;
}

export interface OutboxDatabase {
  [OUTBOX_TABLE]: {
    id: string;
    event_id: string;
    event_name: string;
    payload: unknown;
    correlation_id: string | null;
    created_at: Date;
  };
}

/** Appends integration events to `outbox_events` inside the caller's active transaction in a single batch INSERT. */
export async function appendOutboxEvents(tx: TxToken, events: readonly IntegrationEventItem[]): Promise<void> {
  if (events.length === 0) return;
  // Cast via ::text::jsonb so Postgres reports parameter type `text` (OID 25): postgres.js will not
  // double-stringify JSON strings, and both PGlite and real Postgres store an identical JSONB object.
  const rows = events.map((event) => ({
    event_id: event.id,
    event_name: event.name,
    payload: sql`${JSON.stringify(event.payload)}::text::jsonb`,
    correlation_id: event.correlationId ?? null,
  }));
  await unwrapKyselyTx<OutboxDatabase>(tx)
    .insertInto(OUTBOX_TABLE)
    .values(rows as never)
    .execute();
}

/** Claims up to `limit` unrelayed outbox rows using `FOR UPDATE SKIP LOCKED` inside an active transaction. */
export async function claimOutboxBatch(tx: Transaction<OutboxDatabase>, limit: number): Promise<OutboxRow[]> {
  const result = await sql<OutboxRow>`
    SELECT id::text AS id, event_id, event_name, payload, correlation_id, created_at
    FROM ${sql.table(OUTBOX_TABLE)}
    ORDER BY id ASC
    LIMIT ${limit}
    FOR UPDATE SKIP LOCKED
  `.execute(tx);
  return result.rows;
}

/** Deletes relayed outbox rows by id inside the same transaction that claimed them. */
export async function deleteOutboxRows(tx: Transaction<OutboxDatabase>, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await sql`DELETE FROM ${sql.table(OUTBOX_TABLE)} WHERE id = ANY(${ids}::bigint[])`.execute(tx);
}

/** Helper to narrow an untyped Kysely instance to the outbox table only. */
export function outboxDbOf(db: Kysely<any>): Kysely<OutboxDatabase> {
  return db as Kysely<OutboxDatabase>;
}

export type OutboxBacklogStats = {
  readonly pending: number;
  readonly oldestAgeSeconds: number;
};

/** Returns the count of unrelayed outbox rows and the age (in whole seconds) of the oldest row. */
export async function getOutboxBacklog(db: Kysely<any>): Promise<OutboxBacklogStats> {
  const result = await sql<{ pending: string; oldest_age_seconds: number }>`
    SELECT
      count(*)::text AS pending,
      COALESCE(FLOOR(EXTRACT(EPOCH FROM (now() - min(created_at)))), 0)::double precision AS oldest_age_seconds
    FROM ${sql.table(OUTBOX_TABLE)}
  `.execute(db);
  const row = result.rows[0];
  return {
    pending: Number(row?.pending ?? 0),
    oldestAgeSeconds: Math.max(0, Number(row?.oldest_age_seconds ?? 0)),
  };
}
