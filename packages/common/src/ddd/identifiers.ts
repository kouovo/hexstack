import { Result } from "better-result";

import { ValueObject } from "./value-object";

/** The caller owns the domain error; core never imports domain definitions. */
export function createIdentifierValue<TIdentifier extends IdentifierValue, E extends Error>(
  value: string,
  label: string,
  create: (normalized: string) => TIdentifier,
  onEmpty: (label: string) => E,
): Result<TIdentifier, E> {
  const normalized = value.trim();
  return normalized ? Result.ok(create(normalized)) : Result.err(onEmpty(label));
}

export abstract class IdentifierValue extends ValueObject<string> {
  protected constructor(value: string) {
    super(value);
  }

  get value(): string {
    return this.state;
  }
  override toString(): string {
    return this.state;
  }
  toJSON(): string {
    return this.state;
  }
}
