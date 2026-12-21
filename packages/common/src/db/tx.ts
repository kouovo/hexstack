import { Result } from "better-result";
import { sql, type Kysely, type Transaction as KyselyTransaction } from "kysely";

import type { RunDbTx, TransactionOptions, TxToken } from "../cqrs/tx";

export type DatabaseTransaction<DB = any> = KyselyTransaction<DB>;
/** `DB` is the caller's own table map: a bounded context only sees the tables it owns. */
export type TransactionExecutor<DB = any> = Kysely<DB> | DatabaseTransaction<DB>;

// Keeps the Kysely transaction private to infra/db; app code only forwards opaque TxTokens.
const txByToken = new WeakMap<TxToken, DatabaseTransaction>();

/** Unwraps an opaque TxToken into a typed Kysely transaction for the calling context's tables. */
export function unwrapKyselyTx<DB>(token: TxToken): DatabaseTransaction<DB> {
  const tx = txByToken.get(token);
  if (!tx) throw new Error("Invalid TxToken: must be created by createDbTxRunner");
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

/** Pure Kysely transaction primitive: no knowledge of domain events, outbox, or event dispatchers. */
export function createDbTxRunner(db: Kysely<any>): RunDbTx {
  return async <T, E>(work: (tx: TxToken) => Promise<Result<T, E>>, options: TransactionOptions = {}): Promise<Result<T, E>> => {
    let builder = db.transaction();
    if (options.isolationLevel) {
      builder = builder.setIsolationLevel(options.isolationLevel);
    }

    try {
      return await builder.execute(async (kyselyTx) => {
        if (options.statementTimeoutMs !== undefined) {
          // set_config(..., is_local=true) is equivalent to SET LOCAL; parameterized, no SQL string concat.
          await sql`select set_config('statement_timeout', ${formatStatementTimeout(options.statementTimeoutMs)}, true)`.execute(kyselyTx);
        }

        const token = {} as TxToken;
        txByToken.set(token, kyselyTx);
        try {
          const outcome = await work(token);
          if (Result.isError(outcome)) throw new TransactionRollback(outcome);
          return outcome;
        } finally {
          txByToken.delete(token);
        }
      });
    } catch (error) {
      if (error instanceof TransactionRollback) return error.result as Result<T, E>;
      throw error;
    }
  };
}
