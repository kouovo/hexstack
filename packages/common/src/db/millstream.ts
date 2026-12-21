import { EventBus, type EventItem } from "@millstream/cqrs";
import { ForwarderPublisher } from "@millstream/forwarder";
import { PgQueuePublisher, type SqlDriver } from "@millstream/pg";
import { fromKysely, kyselyTx } from "@millstream/pg/kysely";
import type { Kysely, Transaction } from "kysely";

/** Table `millstream_queue_outbox` (migration 0003). */
export const OUTBOX_TOPIC = "outbox";

/** Writes durable domain events into the outbox table on the caller's explicit Kysely transaction. */
export async function appendOutboxEvents(tx: Transaction<any>, events: readonly EventItem[]): Promise<void> {
  if (events.length === 0) return;
  // The relay polls: LISTEN does not survive transaction-mode poolers.
  const outbox = new PgQueuePublisher(kyselyTx(tx), { notify: false });
  const bus = new EventBus({ publisher: new ForwarderPublisher(outbox, OUTBOX_TOPIC) });
  await bus.publishMany([...events]);
}

/** Each relay delivery runs in its own transaction on a pooled connection. */
export function createMillstreamDriver(db: Kysely<any>): SqlDriver {
  return fromKysely(db);
}
