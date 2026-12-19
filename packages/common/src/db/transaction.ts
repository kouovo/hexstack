import { AsyncLocalStorage } from "node:async_hooks";

import { Result } from "better-result";
import type { IsolationLevel, Kysely, Transaction as KyselyTransaction } from "kysely";
import { sql } from "kysely";

import type { TransactionHook, TransactionHooks } from "../cqrs/transaction.port";
import { container, inject, singleton } from "../di";
import { createLogger } from "../logger";
import type { SqlQueryBuilder } from "./kysely";
import { injectSqlQueryBuilder } from "./query-builder";

export type DatabaseTransaction<DB = any> = KyselyTransaction<DB>;
/** `DB` is the caller's own table map: a bounded context only sees the tables it owns. */
export type TransactionExecutor<DB = any> = Kysely<DB> | DatabaseTransaction<DB>;
export type UntypedTransaction = KyselyTransaction<any>;
export type UntypedTransactionExecutor = Kysely<any> | UntypedTransaction;

export interface TransactionScope {
  transaction: DatabaseTransaction;
  hooks: TransactionHooks;
}

export interface TransactionOptions {
  isolationLevel?: IsolationLevel;
  /** Not re-applied by a nested `withTransaction` (it joins the outer one). */
  statementTimeoutMs?: number;
}

export const TRANSACTION_SCOPE_STORAGE = Symbol.for("TRANSACTION_SCOPE_STORAGE");
export const injectTransactionScopeStorage = () => inject(TRANSACTION_SCOPE_STORAGE);

/** Registers the AsyncLocalStorage that holds the ambient transaction scope. */
export function registerTransactionScopeStorage() {
  if (!container.isRegistered(TRANSACTION_SCOPE_STORAGE)) {
    container.register(TRANSACTION_SCOPE_STORAGE, {
      useValue: new AsyncLocalStorage<TransactionScope>(),
    });
  }
}

/** Ambient transaction scope: joins the active transaction or opens a new one; reads go through getExecutor. */
export interface TransactionManager {
  withTransaction: <T, E>(callback: () => Promise<Result<T, E>>, options?: TransactionOptions) => Promise<Result<T, E>>;
  getExecutor: <DB = any>() => TransactionExecutor<DB>;
  getUntypedExecutor: () => UntypedTransactionExecutor;
  /** Hooks of the active transaction; undefined outside one. */
  currentHooks: () => TransactionHooks | undefined;
}

export const TRANSACTION_MANAGER = Symbol.for("TRANSACTION_MANAGER");
export const injectTransactionManager = () => inject(TRANSACTION_MANAGER);

/** Registers the transaction scope storage and the {@link KyselyTransactionManager} singleton. */
export function registerTransactionManager() {
  registerTransactionScopeStorage();
  if (!container.isRegistered(TRANSACTION_MANAGER)) {
    container.register<TransactionManager>(TRANSACTION_MANAGER, {
      useClass: KyselyTransactionManager,
    });
  }
}

/** Validates a statement timeout in milliseconds (positive, finite) and formats it for `set_config`. */
export function formatStatementTimeout(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    throw new Error(`statementTimeoutMs must be a positive number, got ${ms}`);
  }
  return `${Math.floor(ms)}ms`;
}

const logger = createLogger("transaction");

async function runAfterCommit(hooks: readonly TransactionHook[]): Promise<void> {
  for (const hook of hooks) {
    try {
      await hook();
    } catch (error) {
      logger.warn({ err: error }, "after-commit hook failed; the transaction is committed");
    }
  }
}

/** Carries an Err out through Kysely's rollback path without losing the typed error. */
class TransactionRollback extends Error {
  constructor(readonly result: Result<unknown, unknown>) {
    super("Transaction rolled back");
  }
}

@singleton()
export class KyselyTransactionManager implements TransactionManager {
  constructor(
    @injectTransactionScopeStorage()
    private readonly scopeStorage: AsyncLocalStorage<TransactionScope>,
    @injectSqlQueryBuilder()
    private readonly queryBuilder: SqlQueryBuilder,
  ) {}

  async withTransaction<T, E>(callback: () => Promise<Result<T, E>>, options: TransactionOptions = {}): Promise<Result<T, E>> {
    if (this.currentTransaction) {
      return callback();
    }

    let transactionBuilder = this.queryBuilder.transaction();
    if (options.isolationLevel) {
      transactionBuilder = transactionBuilder.setIsolationLevel(options.isolationLevel);
    }

    const before: TransactionHook[] = [];
    const after: TransactionHook[] = [];
    const hooks: TransactionHooks = {
      beforeCommit: (hook) => void before.push(hook),
      afterCommit: (hook) => void after.push(hook),
    };

    let result: Result<T, E>;
    try {
      result = await transactionBuilder.execute(async (transaction) => {
        if (options.statementTimeoutMs !== undefined && options.statementTimeoutMs > 0) {
          // set_config(..., is_local=true) ≡ SET LOCAL; parameterized, no string concat of SQL.
          await sql`select set_config('statement_timeout', ${formatStatementTimeout(options.statementTimeoutMs)}, true)`.execute(
            transaction,
          );
        }

        return this.scopeStorage.run({ transaction, hooks }, async () => {
          const outcome = await callback();
          if (Result.isError(outcome)) throw new TransactionRollback(outcome);
          for (let hook = before.shift(); hook; hook = before.shift()) await hook();
          return outcome;
        });
      });
    } catch (error) {
      if (error instanceof TransactionRollback) return error.result as Result<T, E>;
      throw error;
    }
    // The scope is gone: an after-commit hook that writes runs on the pool, not in the committed transaction.
    await runAfterCommit(after);
    return result;
  }

  getExecutor<DB = any>(): TransactionExecutor<DB> {
    return this.currentTransaction ?? this.queryBuilder;
  }

  getUntypedExecutor(): UntypedTransactionExecutor {
    return this.currentTransaction ?? this.queryBuilder;
  }

  currentHooks(): TransactionHooks | undefined {
    return this.scopeStorage.getStore()?.hooks;
  }

  private get currentTransaction(): DatabaseTransaction | undefined {
    return this.scopeStorage.getStore()?.transaction;
  }
}
