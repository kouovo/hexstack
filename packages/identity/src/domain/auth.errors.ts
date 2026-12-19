import { TaggedError } from "better-result";

import type { EmailAlreadyRegisteredError, PasswordPolicyViolationError } from "./user/user.errors";

export class RateLimitedError extends TaggedError("RateLimitedError")<{
  policy: "sign-in" | "sign-up";
  retryAfterSeconds: number;
  message: string;
}> {
  readonly kind = "rate-limited";
  readonly retryable = false;

  constructor(args: { policy: "sign-in" | "sign-up"; retryAfterSeconds: number }) {
    super({
      ...args,
      message: `${args.policy} rate limit reached; one attempt refills within ${args.retryAfterSeconds}s. The request was rejected before any password hashing.`,
    });
  }
}

/** Redis failed: authentication fails closed. Retrying after recovery can help. */
export class RateLimiterUnavailableError extends TaggedError("RateLimiterUnavailableError")<{
  policy: string;
  cause: unknown;
  message: string;
}> {
  readonly kind = "unavailable";
  readonly retryable = true;

  constructor(args: { policy: string; cause: unknown }) {
    super({
      ...args,
      message: `Rate limiter for "${args.policy}" is unavailable; the request was rejected (fail closed). Check Redis connectivity.`,
    });
  }
}

/** Explicit account existence is intentional (see README "Authentication"). */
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

export type SignInError = RateLimitedError | RateLimiterUnavailableError | AccountNotFoundError | IncorrectPasswordError;
export type SignUpError = RateLimitedError | RateLimiterUnavailableError | PasswordPolicyViolationError | EmailAlreadyRegisteredError;

/** Catalog for the auth Result contracts and the transport boundary. */
export type AuthError =
  | RateLimitedError
  | RateLimiterUnavailableError
  | AccountNotFoundError
  | IncorrectPasswordError
  | SessionUserMissingError
  | PasswordPolicyViolationError
  | EmailAlreadyRegisteredError;
