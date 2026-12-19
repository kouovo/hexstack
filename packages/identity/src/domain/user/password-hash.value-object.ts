import { ValueObject } from "@app/common/ddd";
import { Result } from "better-result";

import { PasswordHashInvalidError } from "./user.errors";

/** Opaque PHC string: the domain never inspects it. */
export class PasswordHash extends ValueObject<string> {
  private constructor(value: string) {
    super(value);
  }

  static create(value: string): Result<PasswordHash, PasswordHashInvalidError> {
    return value.startsWith("$") ? Result.ok(new PasswordHash(value)) : Result.err(new PasswordHashInvalidError());
  }

  static rehydrate(value: string): PasswordHash {
    return new PasswordHash(value);
  }

  get value(): string {
    return this.state;
  }

  override toString(): string {
    return "[redacted password hash]";
  }

  toJSON(): string {
    return "[redacted password hash]";
  }
}
