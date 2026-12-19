import { Result } from "better-result";
import { expect, test } from "vitest";

import { SessionId } from "./session/session.entity";
import { PasswordHash } from "./user/password-hash.value-object";
import { Password } from "./user/password.value-object";
import { UserEmail } from "./user/user-email.value-object";
import { UserId } from "./user/user-id.value-object";
import { UserRole } from "./user/user-role.value-object";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

const cases = [
  [ok(UserId.create(" usr_1 ")), "usr_1"],
  [SessionId.rehydrate("sess_1"), "sess_1"],
  [ok(UserEmail.create(" Ada@Example.com ")), "ada@example.com"],
  [ok(UserRole.create("member")), "member"],
] as const;

test.each(cases)("value objects explicitly expose their value and public serialization (%#)", (value, expected) => {
  expect(value.value).toBe(expected);
  expect(String(value)).toBe(expected);
  expect(value.toJSON()).toBe(expected);
  expect(JSON.parse(JSON.stringify(value))).toBe(expected);
});

test("explicit value access does not change equality", () => {
  expect(ok(UserEmail.create("ADA@example.com")).equals(ok(UserEmail.create("ada@example.com")))).toBe(true);
  expect(ok(UserRole.create("member")).equals(ok(UserRole.create("viewer")))).toBe(false);
});

test("passwords and hashes retain their separate redacted representations", () => {
  for (const value of [ok(Password.parse("private password")), ok(PasswordHash.create("$private$hash"))]) {
    expect(String(value)).not.toContain("private");
    expect(JSON.stringify(value)).not.toContain("private");
  }
});
