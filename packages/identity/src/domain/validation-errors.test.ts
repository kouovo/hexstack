import { isDomainError } from "@app/common/ddd";
import { Result } from "better-result";
import { expect, test } from "vitest";

import { PasswordHash } from "./user/password-hash.value-object";
import { UserEmail } from "./user/user-email.value-object";
import { UserId } from "./user/user-id.value-object";
import { UserRole } from "./user/user-role.value-object";
import { PasswordHashInvalidError, UserEmailInvalidError, UserIdRequiredError, UserRoleInvalidError } from "./user/user.errors";

const cases = [
  [() => UserId.create(" "), UserIdRequiredError, { field: "userId" }],
  [() => UserEmail.create("invalid"), UserEmailInvalidError, { rule: "valid-email" }],
  [() => UserRole.create("root"), UserRoleInvalidError, { role: "root" }],
  [() => PasswordHash.create("private plaintext"), PasswordHashInvalidError, { format: "PHC" }],
] as const;

test.each(cases)("invalid value returns its specific domain error (%#)", (create, ErrorClass, fields) => {
  const result: Result<unknown, Error> = create();
  expect(Result.isError(result)).toBe(true);
  if (Result.isOk(result)) throw new Error("expected Err result");
  const error = result.error;
  expect(isDomainError(error)).toBe(true);
  expect(error).toBeInstanceOf(ErrorClass);
  expect(error).toMatchObject({ _tag: ErrorClass.name, retryable: false, ...fields });
  expect(error).not.toHaveProperty("code");
});

test("password hash validation does not retain or serialize supplied secrets", () => {
  const result = PasswordHash.create("private plaintext");
  if (Result.isOk(result)) throw new Error("expected Err result");
  expect(result.error).toBeInstanceOf(PasswordHashInvalidError);
  expect(JSON.stringify(result.error)).not.toContain("private plaintext");
  expect(Object.values(result.error)).not.toContain("private plaintext");
});
