import { Result } from "better-result";

import type { DomainEventItem, IntegrationEventItem } from "../../ddd/events";
import type { RunInTx, TransactionOptions, TxToken } from "../tx";

export type FakeTxRunnerOptions = {
  readonly log?: string[];
  readonly runs?: (TransactionOptions | undefined)[];
  readonly appendOutbox?: (events: readonly IntegrationEventItem[]) => Promise<unknown> | unknown;
  readonly dispatchInProcess?: (events: readonly DomainEventItem[]) => Promise<unknown> | unknown;
};

/**
 * In-memory {@link RunInTx} reproducing the real commit/rollback, outbox append, and post-commit dispatch contract.
 */
export function createFakeTxRunner(options: FakeTxRunnerOptions = {}): RunInTx {
  const { log, runs, appendOutbox, dispatchInProcess } = options;

  return async (work, txOptions) => {
    runs?.push(txOptions);
    const token = {} as TxToken;
    let outcome: Result<
      {
        readonly value: any;
        readonly domainEvents?: readonly DomainEventItem[];
        readonly integrationEvents?: readonly IntegrationEventItem[];
      },
      any
    >;
    try {
      outcome = await work(token);
      if (Result.isError(outcome)) {
        log?.push("rollback");
        return outcome;
      }
      const integrationEvents = outcome.value.integrationEvents ?? [];
      if (integrationEvents.length > 0 && appendOutbox) {
        await appendOutbox(integrationEvents);
      }
    } catch (error) {
      log?.push("rollback");
      throw error;
    }

    log?.push("commit");
    const domainEvents = outcome.value.domainEvents ?? [];
    if (domainEvents.length > 0 && dispatchInProcess) {
      try {
        await dispatchInProcess(domainEvents);
      } catch {
        // Best-effort post-commit dispatch: match production semantics.
      }
    }
    return Result.ok(outcome.value.value);
  };
}
