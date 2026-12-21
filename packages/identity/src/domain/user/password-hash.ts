import { Result } from "better-result";

import { PasswordHashInvalidError } from "./user.errors";

const passwordHashSecret = Symbol("passwordHash");

/** Opaque PHC string: Symbol-keyed so logs and JSON never serialize it. */
export type PasswordHash = {
  readonly [passwordHashSecret]: string;
  toString(): string;
  toJSON(): string;
};

function sealPasswordHash(value: string): PasswordHash {
  return Object.freeze({
    [passwordHashSecret]: value,
    toString: () => "[redacted password hash]",
    toJSON: () => "[redacted password hash]",
  });
}

export function parsePasswordHash(raw: string): Result<PasswordHash, PasswordHashInvalidError> {
  return raw.startsWith("$") ? Result.ok(sealPasswordHash(raw)) : Result.err(new PasswordHashInvalidError());
}

/** Trusted constructor for values returned by the hasher or read from storage. */
export function asPasswordHash(value: string): PasswordHash {
  return sealPasswordHash(value);
}

export function revealPasswordHash(hash: PasswordHash): string {
  return hash[passwordHashSecret];
}
