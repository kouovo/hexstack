import type { Result } from "better-result";
import type { IsolationLevel } from "kysely";

import type { DomainEventItem, IntegrationEventItem } from "../ddd/events";

/** Opaque token representing an active database transaction; only infra/db unwraps it. */
export type TxToken = { readonly __brand: "TxToken" };

export type TransactionOptions = {
  readonly isolationLevel?: IsolationLevel;
  readonly statementTimeoutMs?: number;
};

/** Pure database transaction primitive with no knowledge of domain or integration events. */
export type RunDbTx = <T, E>(work: (tx: TxToken) => Promise<Result<T, E>>, options?: TransactionOptions) => Promise<Result<T, E>>;

/**
 * Value returned by a transactional use case together with the events it produced:
 * - `domainEvents` stay in-process (post-commit, best-effort).
 * - `integrationEvents` are persisted into the transactional outbox (same transaction, at-least-once).
 */
export type TxOutcome<T> = {
  readonly value: T;
  readonly domainEvents?: readonly DomainEventItem[];
  readonly integrationEvents?: readonly IntegrationEventItem[];
};

/** Runs `work` inside one transaction, writing integration events to outbox before commit and dispatching domain events after commit. */
export type RunInTx = <T, E>(
  work: (tx: TxToken) => Promise<Result<TxOutcome<T>, E>>,
  options?: TransactionOptions,
) => Promise<Result<T, E>>;
