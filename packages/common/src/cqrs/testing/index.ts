import { AsyncLocalStorage } from "node:async_hooks";

import { Result } from "better-result";

import type { z } from "../../zod";
import type { ApplicationTransactionOptions, ApplicationTransactionPort, TransactionHook, TransactionHooks } from "../transaction.port";

/**
 * In-memory {@link ApplicationTransactionPort} with the real hook semantics: a nested `run` joins the outer one,
 * before-commit hooks run inside it (a throw rolls back), after-commit hooks run after "commit" and never throw.
 * `log` records "commit" / "rollback" of each outermost run.
 */
export class FakeApplicationTransaction implements ApplicationTransactionPort {
  readonly runs: (ApplicationTransactionOptions | undefined)[] = [];
  private readonly active = new AsyncLocalStorage<TransactionHooks>();

  constructor(readonly log: string[] = []) {}

  async run<T, E>(callback: () => Promise<Result<T, E>>, options?: ApplicationTransactionOptions): Promise<Result<T, E>> {
    if (this.active.getStore()) return callback();
    this.runs.push(options);
    const before: TransactionHook[] = [];
    const after: TransactionHook[] = [];
    const hooks: TransactionHooks = { beforeCommit: (hook) => void before.push(hook), afterCommit: (hook) => void after.push(hook) };
    let result: Result<T, E>;
    try {
      result = await this.active.run(hooks, async () => {
        const outcome = await callback();
        if (Result.isError(outcome)) return outcome;
        for (let hook = before.shift(); hook; hook = before.shift()) await hook();
        return outcome;
      });
    } catch (error) {
      this.log.push("rollback");
      throw error;
    }
    if (Result.isError(result)) {
      this.log.push("rollback");
      return result;
    }
    this.log.push("commit");
    for (const hook of after)
      await Promise.resolve()
        .then(hook)
        .catch(() => undefined);
    return result;
  }

  current(): TransactionHooks | undefined {
    return this.active.getStore();
  }
}

/**
 * Wraps a command handler for tests the way the mediator calls it: the command schema validates and parses
 * the raw input before the handler sees the typed payload.
 */
export const parsedHandler = <S extends z.ZodType, R>(schema: S, run: (payload: z.output<S>) => Promise<R>) => ({
  execute: async (input: z.input<S>): Promise<R> => run(schema.parse(input)),
});
