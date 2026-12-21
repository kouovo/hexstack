import type { EventItem } from "@millstream/cqrs";
import { Result } from "better-result";
import { sql, type Kysely, type Transaction as KyselyTransaction } from "kysely";

import type { RunInTx, TransactionOptions, TxToken } from "../cqrs/tx";
import { createLogger } from "../logger";
import { appendOutboxEvents } from "./millstream";

export type DatabaseTransaction<DB = any> = KyselyTransaction<DB>;
/** `DB` is the caller's own table map: a bounded context only sees the tables it owns. */
export type TransactionExecutor<DB = any> = Kysely<DB> | DatabaseTransaction<DB>;

// Keeps the Kysely transaction private to infra/db; app code only forwards opaque TxTokens.
const txByToken = new WeakMap<TxToken, DatabaseTransaction>();

/** Unwraps an opaque TxToken into a typed Kysely transaction for the calling context's tables. */
export function unwrapKyselyTx<DB>(token: TxToken): DatabaseTransaction<DB> {
  const tx = txByToken.get(token);
  if (!tx) throw new Error("Invalid TxToken: must be created by createTxRunner");
  return tx as DatabaseTransaction<DB>;
}

/** Validates a statement timeout in milliseconds (positive, finite) and formats it for `set_config`. */
export function formatStatementTimeout(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    throw new Error(`statementTimeoutMs must be a positive number, got ${ms}`);
  }
  return `${Math.floor(ms)}ms`;
}

/** Carries an Err out through Kysely's rollback path without losing the typed error. */
class TransactionRollback extends Error {
  constructor(readonly result: Result<unknown, unknown>) {
    super("Transaction rolled back");
  }
}

export type TxRunnerDeps = {
  readonly db: Kysely<any>;
  /** Events with at least one outbox subscription; only these are persisted into the outbox table. */
  readonly durableEventNames?: ReadonlySet<string>;
  readonly appendOutbox?: (tx: DatabaseTransaction, events: readonly EventItem[]) => Promise<void>;
  /** Best-effort post-commit broadcast for all events. */
  readonly publishInProcess?: (events: readonly EventItem[]) => Promise<unknown>;
};

const defaultLogger = createLogger("transaction");

/**
 * Creates a {@link RunInTx} backed by Kysely. Every write passes an explicit {@link TxToken}, durable events
 * are written to the outbox before commit in the same transaction, and all events are broadcast after commit.
 */
export function createTxRunner(deps: TxRunnerDeps): RunInTx {
  const durableEventNames = deps.durableEventNames ?? new Set<string>();
  const writeOutbox = deps.appendOutbox ?? appendOutboxEvents;

  return async <T, E>(
    work: (tx: TxToken) => Promise<Result<{ readonly value: T; readonly events?: readonly EventItem[] }, E>>,
    options: TransactionOptions = {},
  ): Promise<Result<T, E>> => {
    let builder = deps.db.transaction();
    if (options.isolationLevel) {
      builder = builder.setIsolationLevel(options.isolationLevel);
    }

    let committedEvents: readonly EventItem[] = [];
    let result: Result<T, E>;

    try {
      result = await builder.execute(async (kyselyTx) => {
        if (options.statementTimeoutMs !== undefined) {
          // set_config(..., is_local=true) is equivalent to SET LOCAL; parameterized, no SQL string concat.
          await sql`select set_config('statement_timeout', ${formatStatementTimeout(options.statementTimeoutMs)}, true)`.execute(kyselyTx);
        }

        const token = {} as TxToken;
        txByToken.set(token, kyselyTx);
        try {
          const outcome = await work(token);
          if (Result.isError(outcome)) throw new TransactionRollback(outcome);

          const events = outcome.value.events ?? [];
          const durable = events.filter(({ event }) => durableEventNames.has(event.name));
          if (durable.length > 0) {
            await writeOutbox(kyselyTx, durable);
          }

          committedEvents = events;
          return Result.ok(outcome.value.value);
        } finally {
          txByToken.delete(token);
        }
      });
    } catch (error) {
      if (error instanceof TransactionRollback) return error.result as Result<T, E>;
      throw error;
    }

    if (committedEvents.length > 0 && deps.publishInProcess) {
      try {
        await deps.publishInProcess(committedEvents);
      } catch (error) {
        defaultLogger.warn(
          { err: error, eventIds: committedEvents.map(({ uuid }) => uuid) },
          "post-commit broadcast failed; committed writes and outbox rows stand",
        );
      }
    }

    return result;
  };
}
