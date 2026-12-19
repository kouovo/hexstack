import type { Result } from "better-result";

import {
  APPLICATION_TRANSACTION_PORT,
  type ApplicationTransactionOptions,
  type ApplicationTransactionPort,
  type TransactionHooks,
} from "../cqrs/transaction.port";
import { container, singleton } from "../di";
import { env } from "../env";
import { injectTransactionManager, type TransactionManager } from "./transaction";

/** Per-context default statement timeouts, read from the environment at the composition edge. */
export interface StatementTimeoutDefaults {
  defaultTimeoutMs: number;
  heavyTimeoutMs: number;
}

@singleton()
export class ApplicationTransactionAdapter implements ApplicationTransactionPort {
  constructor(
    @injectTransactionManager()
    private readonly transactionManager: TransactionManager,
  ) {}

  run<T, E>(callback: () => Promise<Result<T, E>>, options: ApplicationTransactionOptions = {}): Promise<Result<T, E>> {
    const statementTimeoutMs = resolveStatementTimeoutMs(options, {
      defaultTimeoutMs: env.DB_STATEMENT_TIMEOUT_MS,
      heavyTimeoutMs: env.DB_HEAVY_STATEMENT_TIMEOUT_MS,
    });

    return this.transactionManager.withTransaction(callback, {
      isolationLevel: options.isolationLevel ?? "read committed",
      statementTimeoutMs,
    });
  }

  current(): TransactionHooks | undefined {
    return this.transactionManager.currentHooks();
  }
}

/**
 * Resolves the statement timeout for a transaction: an explicit positive value wins (0 disables);
 * otherwise `heavy` picks the heavy default, everything else the ordinary default. Non-positive defaults
 * mean disabled (undefined).
 */
export function resolveStatementTimeoutMs(
  options: Pick<ApplicationTransactionOptions, "statementTimeoutMs" | "heavy">,
  defaults: StatementTimeoutDefaults,
): number | undefined {
  if (options.statementTimeoutMs !== undefined) {
    return options.statementTimeoutMs > 0 ? options.statementTimeoutMs : undefined;
  }

  const fromEnv = options.heavy ? defaults.heavyTimeoutMs : defaults.defaultTimeoutMs;
  return fromEnv > 0 ? fromEnv : undefined;
}

export function registerApplicationTransactionPort() {
  container.registerSingleton(APPLICATION_TRANSACTION_PORT, ApplicationTransactionAdapter);
}
