import { Result } from "better-result";

import type { RunDbTx, RunInTx, TxOutcome, TxToken } from "../cqrs/tx";
import type { DomainEventItem, IntegrationEventItem } from "../ddd/events";
import { createLogger } from "../logger";

export type TransactionalEventHooks = {
  /** Persists integration events inside the same database transaction before commit. */
  readonly appendOutbox: (tx: TxToken, events: readonly IntegrationEventItem[]) => Promise<void>;
  /** Dispatches internal domain events in-process after commit (best-effort). */
  readonly dispatchInProcess?: (events: readonly DomainEventItem[]) => Promise<void>;
};

const logger = createLogger("transactional-events");

/**
 * Composes a pure database transaction primitive (`RunDbTx`) with transactional integration-event outbox
 * persistence and post-commit in-process domain-event dispatch.
 */
export function withDomainEvents(runDbTx: RunDbTx, hooks: TransactionalEventHooks): RunInTx {
  return async <T, E>(work: (tx: TxToken) => Promise<Result<TxOutcome<T>, E>>, options?: Parameters<RunDbTx>[1]): Promise<Result<T, E>> => {
    let committedDomainEvents: readonly DomainEventItem[] = [];

    const result = await runDbTx<T, E>(async (tx) => {
      const outcome = await work(tx);
      if (Result.isError(outcome)) return outcome;

      const integrationEvents = outcome.value.integrationEvents ?? [];
      if (integrationEvents.length > 0) {
        await hooks.appendOutbox(tx, integrationEvents);
      }

      committedDomainEvents = outcome.value.domainEvents ?? [];
      return Result.ok(outcome.value.value);
    }, options);

    if (Result.isOk(result) && committedDomainEvents.length > 0 && hooks.dispatchInProcess) {
      try {
        await hooks.dispatchInProcess(committedDomainEvents);
      } catch (err) {
        logger.warn({ err, eventIds: committedDomainEvents.map((e) => e.id) }, "post-commit domain event dispatch failed");
      }
    }

    return result;
  };
}
