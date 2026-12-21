import { Result } from "better-result";

/** A state with no targets is terminal. */
export type TransitionTable<TState extends string> = { readonly [K in TState]: readonly TState[] };

/** Stateless transition validator for a domain status enum. */
export interface StateMachine<TState extends string> {
  readonly subject: string;
  readonly states: readonly TState[];
  targets(from: TState): readonly TState[];
  can(from: TState, to: TState): boolean;
  isTerminal(state: TState): boolean;
  validate<E>(from: TState, to: TState, onInvalid: () => E): Result<void, E>;
}

export function defineStateMachine<TState extends string>(subject: string, table: TransitionTable<TState>): StateMachine<TState> {
  const states = Object.keys(table) as TState[];
  const can = (from: TState, to: TState): boolean => table[from].includes(to);
  return {
    subject,
    states,
    targets: (from) => table[from],
    can,
    isTerminal: (state) => table[state].length === 0,
    validate: (from, to, onInvalid) => (can(from, to) ? Result.ok() : Result.err(onInvalid())),
  };
}
