import { TaggedError } from "better-result";

export class UserIdRequiredError extends TaggedError("UserIdRequiredError")<{ message: string }> {
  readonly kind = "validation";
  readonly retryable = false;
  readonly field = "userId";
  constructor() {
    super({ message: "User ID is required" });
  }
}

export class UserEmailInvalidError extends TaggedError("UserEmailInvalidError")<{ message: string }> {
  readonly kind = "validation";
  readonly retryable = false;
  readonly rule = "valid-email";
  constructor() {
    super({ message: "Email address is invalid" });
  }
}

export class UserRoleInvalidError extends TaggedError("UserRoleInvalidError")<{ role: string; message: string }> {
  readonly kind = "validation";
  readonly retryable = false;
  constructor(role: string) {
    super({ role, message: `Unknown role "${role}"` });
  }
}

/** A hasher/rehydration invariant, not public input. Never retain the supplied hash or plaintext. */
export class PasswordHashInvalidError extends TaggedError("PasswordHashInvalidError")<{ message: string }> {
  readonly kind = "internal";
  readonly retryable = false;
  readonly format = "PHC";
  constructor() {
    super({ message: "Password hash must be a PHC string" });
  }
}

export type UserValidationError = UserIdRequiredError | UserEmailInvalidError | UserRoleInvalidError;

export class EmailAlreadyRegisteredError extends TaggedError("EmailAlreadyRegisteredError")<{
  detectedBy: "lookup" | "unique-constraint";
  cause?: unknown;
  message: string;
}> {
  readonly kind = "conflict";
  readonly retryable = false;
  constructor(args: { detectedBy: "lookup" | "unique-constraint"; cause?: unknown }) {
    super({
      ...args,
      message: `Sign-up rejected: the email is already registered (detected by ${args.detectedBy}). No account, session or event was created.`,
    });
  }
}

export type UserError = EmailAlreadyRegisteredError | UserValidationError;

export class PasswordPolicyViolationError extends TaggedError("PasswordPolicyViolationError")<{
  rule: string;
  message: string;
}> {
  readonly kind = "invalid-input";
  readonly retryable = false;

  constructor(args: { rule: string }) {
    super({ rule: args.rule, message: `New password rejected by the domain password policy: ${args.rule}. Nothing was hashed or stored.` });
  }
}
