import type { EventItem } from "@millstream/cqrs";
import { Result } from "better-result";

import type { RunInTx, TransactionOptions, TxToken } from "../tx";

export type FakeTxRunnerOptions = {
  readonly log?: string[];
  readonly runs?: (TransactionOptions | undefined)[];
  readonly durableEventNames?: ReadonlySet<string>;
  readonly appendOutbox?: (events: readonly EventItem[]) => Promise<unknown> | unknown;
  readonly publishInProcess?: (events: readonly EventItem[]) => Promise<unknown> | unknown;
};

/**
 * In-memory {@link RunInTx} with the same commit/rollback and outbox/broadcast semantics as the SQL runner.
 * No AsyncLocalStorage: passes a fresh opaque TxToken directly into `work`.
 */
export function createFakeTxRunner(options: FakeTxRunnerOptions = {}): RunInTx {
  const { log, runs, durableEventNames = new Set<string>(), appendOutbox, publishInProcess } = options;

  return async (work, txOptions) => {
    runs?.push(txOptions);
    const token = {} as TxToken;
    let outcome: Result<{ readonly value: any; readonly events?: readonly EventItem[] }, any>;
    try {
      outcome = await work(token);
      if (Result.isError(outcome)) {
        log?.push("rollback");
        return outcome;
      }
      const events = outcome.value.events ?? [];
      const durable = events.filter(({ event }) => durableEventNames.has(event.name));
      if (durable.length > 0 && appendOutbox) {
        await appendOutbox(durable);
      }
    } catch (error) {
      log?.push("rollback");
      throw error;
    }

    log?.push("commit");
    const events = outcome.value.events ?? [];
    if (events.length > 0 && publishInProcess) {
      try {
        await publishInProcess(events);
      } catch {
        // Best-effort post-commit broadcast: match production semantics.
      }
    }
    return Result.ok(outcome.value.value);
  };
}
