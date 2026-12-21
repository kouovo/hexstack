import type { EventItem } from "@millstream/cqrs";
import type { Result } from "better-result";
import type { IsolationLevel } from "kysely";

/** Opaque token representing an active database transaction; only infra/db unwraps it. */
export type TxToken = { readonly __brand: "TxToken" };

export type TransactionOptions = {
  readonly isolationLevel?: IsolationLevel;
  readonly statementTimeoutMs?: number;
};

/** Value returned by transactional work together with the domain events it produced. */
export type TxOutcome<T> = {
  readonly value: T;
  readonly events?: readonly EventItem[];
};

/**
 * Runs `work` inside one transaction. On Ok, durable events are written to the outbox in the same transaction
 * and all events are broadcast in-process after commit. On Err or throw, writes and events roll back.
 */
export type RunInTx = <T, E>(
  work: (tx: TxToken) => Promise<Result<TxOutcome<T>, E>>,
  options?: TransactionOptions,
) => Promise<Result<T, E>>;
