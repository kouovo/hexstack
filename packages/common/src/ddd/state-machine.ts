import { Result } from "better-result";

/** A state with no targets is terminal. */
export type TransitionTable<TState extends string> = { readonly [K in TState]: readonly TState[] };

/** Stateless: validates a transition between a persisted status and a requested one. */
export class StateMachine<TState extends string> {
  constructor(
    /** Used in error messages, e.g. "app build". */
    readonly subject: string,
    private readonly table: TransitionTable<TState>,
  ) {}

  get states(): TState[] {
    return Object.keys(this.table) as TState[];
  }

  targets(from: TState): readonly TState[] {
    return this.table[from];
  }

  can(from: TState, to: TState): boolean {
    return this.table[from].includes(to);
  }

  isTerminal(state: TState): boolean {
    return this.table[state].length === 0;
  }

  /** The caller supplies its domain error, so this stays independent of any bounded context. */
  validate<E>(from: TState, to: TState, onInvalid: () => E): Result<void, E> {
    return this.can(from, to) ? Result.ok() : Result.err(onInvalid());
  }
}

export function defineStateMachine<TState extends string>(subject: string, table: TransitionTable<TState>): StateMachine<TState> {
  return new StateMachine(subject, table);
}
