import { TaggedError } from "better-result";

import type { EmailAlreadyRegisteredError, PasswordPolicyViolationError } from "./user/user.errors";

/** Explicit account existence is intentional (see docs/auth.md). */
export class AccountNotFoundError extends TaggedError("AccountNotFoundError")<{ message: string }> {
  readonly kind = "not-found";
  readonly retryable = false;
  constructor() {
    super({ message: "Sign-in rejected: no account uses this email. No session was created." });
  }
}

export class IncorrectPasswordError extends TaggedError("IncorrectPasswordError")<{
  userId: string;
  message: string;
}> {
  readonly kind = "unauthorized";
  readonly retryable = false;
  constructor(args: { userId: string }) {
    super({ userId: args.userId, message: `Sign-in rejected for user ${args.userId}: password did not verify. No session was created.` });
  }
}

export class SessionUserMissingError extends TaggedError("SessionUserMissingError")<{
  userId: string;
  message: string;
}> {
  readonly kind = "unauthorized";
  readonly retryable = false;
  constructor(args: { userId: string }) {
    super({ userId: args.userId, message: `Signed-in user ${args.userId} no longer exists; the client must sign in again.` });
  }
}

export type SignInError = AccountNotFoundError | IncorrectPasswordError;
export type SignUpError = PasswordPolicyViolationError | EmailAlreadyRegisteredError;

/** Catalog for the auth Result contracts and the transport boundary. */
export type AuthError =
  | AccountNotFoundError
  | IncorrectPasswordError
  | SessionUserMissingError
  | PasswordPolicyViolationError
  | EmailAlreadyRegisteredError;
