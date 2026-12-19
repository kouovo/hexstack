import { TaggedError } from "better-result";

/** A required identifier or label was empty. */
export class IdentifierRequiredError extends TaggedError("IdentifierRequiredError")<{
  label: string;
  message: string;
}> {
  readonly kind = "validation";
  readonly retryable = false;
  constructor(label: string) {
    super({ label, message: `${label} is required` });
  }
}

/** A state machine rejected a transition; `subject` names the thing being transitioned. */
export class StateTransitionNotAllowedError extends TaggedError("StateTransitionNotAllowedError")<{
  subject: string;
  from: string;
  to: string;
  message: string;
}> {
  readonly kind = "conflict";
  readonly retryable = false;
  constructor(args: { subject: string; from: string; to: string }) {
    super({
      ...args,
      message: `Cannot transition ${args.subject} from ${args.from} to ${args.to}`,
    });
  }
}

/** Generic conflict, e.g. a duplicate or stale write a caller may resolve by reloading. */
export class ConflictError extends TaggedError("ConflictError")<{ message: string }> {
  readonly kind = "conflict";
  readonly retryable = false;
  constructor(message = "Conflict") {
    super({ message });
  }
}

/** Infrastructure database failure; retryable by background jobs. Never projected to clients. */
export class DatabaseError extends TaggedError("DatabaseError")<{
  message: string;
  cause?: unknown;
  metadata?: unknown;
}> {
  readonly kind = "internal";
  readonly retryable = true;
  constructor(message = "Database error", cause?: unknown, metadata?: unknown) {
    super({ message, cause, metadata });
  }
}

/** The caller is not authenticated; message is safe to show when it is a plain default. */
export class UnauthorizedError extends TaggedError("UnauthorizedError")<{ message: string }> {
  readonly kind = "unauthorized";
  readonly retryable = false;
  constructor(message = "Unauthorized") {
    super({ message });
  }
}

/** The caller is authenticated but lacks the required permission. */
export class ForbiddenError extends TaggedError("ForbiddenError")<{ message: string }> {
  readonly kind = "forbidden";
  readonly retryable = false;
  constructor(message = "Forbidden") {
    super({ message });
  }
}

/** A requested resource does not exist. */
export class NotFoundError extends TaggedError("NotFoundError")<{ message: string }> {
  readonly kind = "not-found";
  readonly retryable = false;
  constructor(message = "Not found") {
    super({ message });
  }
}

/** Unexpected server-side failure; retryable by background jobs. Never projected to clients. */
export class InternalServerError extends TaggedError("InternalServerError")<{
  message: string;
  cause?: unknown;
  metadata?: unknown;
}> {
  readonly kind = "internal";
  readonly retryable = true;
  constructor(message = "Internal server error", cause?: unknown, metadata?: unknown) {
    super({ message, cause, metadata });
  }
}

/** A feature is deliberately not implemented by the selected adapter. */
export class NotImplementedError extends TaggedError("NotImplementedError")<{ message: string }> {
  readonly kind = "not-implemented";
  readonly retryable = false;
  constructor(message = "Not implemented") {
    super({ message });
  }
}

/** Another operation currently holds the resource. */
export class ResourceBusyError extends TaggedError("ResourceBusyError")<{ message: string }> {
  readonly kind = "locked";
  readonly retryable = false;
  constructor(message = "Resource is busy") {
    super({ message });
  }
}

/** A distributed lock stayed held past the retry budget. Safe to retry shortly; `resource` is internal, never public. */
export class LockContentionError extends TaggedError("LockContentionError")<{
  resource: string;
  ttlMs: number;
  message: string;
}> {
  readonly kind = "locked";
  readonly retryable = true;
  constructor(resource: string, ttlMs: number) {
    super({ resource, ttlMs, message: "Resource is busy, please try again shortly." });
  }
}

/** The caller exceeded a rate limit; see `retryAfterSeconds` when available. */
export class TooManyRequestsError extends TaggedError("TooManyRequestsError")<{ message: string }> {
  readonly kind = "rate-limited";
  readonly retryable = false;
  constructor(message = "Too many requests") {
    super({ message });
  }
}

export type CommonError =
  | IdentifierRequiredError
  | StateTransitionNotAllowedError
  | ConflictError
  | UnauthorizedError
  | ForbiddenError
  | NotFoundError
  | NotImplementedError
  | ResourceBusyError
  | LockContentionError
  | TooManyRequestsError;
