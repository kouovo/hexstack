import { Result } from "better-result";
import { describe, expect, test } from "vitest";

import { PasswordHash } from "./password-hash.value-object";
import { Password } from "./password.value-object";
import { PasswordHashInvalidError, PasswordPolicyViolationError } from "./user.errors";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

describe(Password.name, () => {
  test.each(["correct horse", "12345678", "a".repeat(100), "P@ss w0rd!~"])("accepts %j", (raw) => {
    expect(ok(Password.parse(raw)).reveal()).toBe(raw);
  });

  test.each([
    ["too short", "1234567", "at least 8"],
    ["too long", "a".repeat(101), "at most 100"],
    ["leading space", " password1", "start or end with a space"],
    ["trailing space", "password1 ", "start or end with a space"],
    ["non-ASCII", "pässwörd123", "printable ASCII"],
    ["control char", "pass\tword1", "printable ASCII"],
  ])("rejects %s with a specific reason", (_label, raw, reason) => {
    const result = Password.parse(raw);
    expect(Result.isError(result)).toBe(true);
    if (Result.isOk(result)) throw new Error("expected Err result");
    expect(result.error).toBeInstanceOf(PasswordPolicyViolationError);
    expect(result.error.message).toContain(reason);
  });

  test("never serialises the secret", () => {
    const password = ok(Password.parse("correct horse"));
    expect(JSON.stringify({ password })).not.toContain("correct horse");
    expect(`${password}`).not.toContain("correct horse");
  });
});

describe(PasswordHash.name, () => {
  test("is opaque and redacted, but keeps its value for the repository", () => {
    const hash = ok(PasswordHash.create("$argon2id$v=19$m=16384,t=3,p=1$salt$tag"));
    expect(hash.value).toContain("$argon2id$");
    expect(JSON.stringify({ hash })).not.toContain("argon2id");
    const invalid = PasswordHash.create("plaintext");
    expect(Result.isError(invalid) && invalid.error).toBeInstanceOf(PasswordHashInvalidError);
  });
});
