import { Result } from "better-result";
import { describe, expect, test } from "vitest";

import { UserRoleChangedEvent } from "./events/user-role-changed.event";
import { UserSignedUpEvent } from "./events/user-signed-up.event";
import { parsePassword, revealPassword } from "./password";
import { asPasswordHash, parsePasswordHash, revealPasswordHash } from "./password-hash";
import { changeUserPasswordHash, changeUserRole, signUpUser } from "./user";
import { parseUserEmail } from "./user-email";
import { parseUserId } from "./user-id";
import { parseUserRole } from "./user-role";
import {
  PasswordHashInvalidError,
  PasswordPolicyViolationError,
  UserEmailInvalidError,
  UserIdRequiredError,
  UserRoleInvalidError,
} from "./user.errors";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

const errOf = <T, E>(result: Result<T, E>): E => {
  if (Result.isOk(result)) throw new Error("expected Err result");
  return result.error;
};

describe("user domain functions", () => {
  test("signUpUser creates a member and emits UserSignedUpEvent", () => {
    const email = ok(parseUserEmail("Ada@Example.com"));
    const hash = asPasswordHash("$argon2id$stub");
    const { user, events } = signUpUser(email, hash);

    expect(user.email).toBe("ada@example.com");
    expect(user.role).toBe("member");
    expect(revealPasswordHash(user.passwordHash)).toBe("$argon2id$stub");
    expect(events).toEqual([
      expect.objectContaining({ kind: "domain", name: UserSignedUpEvent.name, payload: { userId: user.id, email: "ada@example.com" } }),
    ]);
  });

  test("changeUserRole emits UserRoleChangedEvent only when the role changes", () => {
    const { user } = signUpUser(ok(parseUserEmail("ada@example.com")), asPasswordHash("$stub"));
    const same = changeUserRole(user, "member");
    expect(same.changed).toBe(false);
    expect(same.events).toEqual([]);

    const promoted = changeUserRole(user, "admin");
    expect(promoted.changed).toBe(true);
    expect(promoted.user.role).toBe("admin");
    expect(user.role).toBe("member"); // immutable
    expect(promoted.events).toEqual([
      expect.objectContaining({
        kind: "domain",
        name: UserRoleChangedEvent.name,
        payload: { userId: user.id, previousRole: "member", role: "admin" },
      }),
    ]);
  });

  test("changeUserPasswordHash returns a new user with updated hash", () => {
    const { user } = signUpUser(ok(parseUserEmail("ada@example.com")), asPasswordHash("$old"));
    const updated = changeUserPasswordHash(user, asPasswordHash("$new"));
    expect(revealPasswordHash(updated.passwordHash)).toBe("$new");
    expect(revealPasswordHash(user.passwordHash)).toBe("$old");
  });

  test("password and passwordHash redact toString and JSON.stringify", () => {
    const password = ok(parsePassword("correct horse"));
    expect(revealPassword(password)).toBe("correct horse");
    expect(String(password)).toBe("[redacted password]");
    expect(JSON.stringify(password)).toBe('"[redacted password]"');

    const hash = ok(parsePasswordHash("$argon2id$secret"));
    expect(String(hash)).toBe("[redacted password hash]");
    expect(JSON.stringify(hash)).toBe('"[redacted password hash]"');
  });

  test("parsers reject invalid values with typed errors", () => {
    expect(errOf(parsePassword("short"))).toBeInstanceOf(PasswordPolicyViolationError);
    expect(errOf(parsePassword(" leading space"))).toBeInstanceOf(PasswordPolicyViolationError);
    expect(errOf(parsePasswordHash("plain"))).toBeInstanceOf(PasswordHashInvalidError);
    expect(errOf(parseUserEmail("not-an-email"))).toBeInstanceOf(UserEmailInvalidError);
    expect(errOf(parseUserId("   "))).toBeInstanceOf(UserIdRequiredError);
    expect(errOf(parseUserRole("root"))).toBeInstanceOf(UserRoleInvalidError);
  });
});
