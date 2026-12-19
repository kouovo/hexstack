import { isTaggedError, type AnyTaggedError } from "better-result";

/** Transport-neutral classification; `_tag` remains the concrete failure's identity. */
export type ErrorKind =
  | "invalid-input"
  | "validation"
  | "unauthorized"
  | "forbidden"
  | "not-found"
  | "conflict"
  | "locked"
  | "rate-limited"
  | "unavailable"
  | "not-implemented"
  | "internal";

/**
 * Contract of an expected business/operational failure: a better-result TaggedError carrying the server-side
 * handling category and retry policy. Return it inside a Result; translate it only at process boundaries.
 */
export type DomainError<Tag extends string = string> = AnyTaggedError & {
  readonly _tag: Tag;
  /** Server-side handling category, not a public identifier or a retry policy. */
  readonly kind: ErrorKind;
  /** Whether retrying a BullMQ job can help. */
  readonly retryable: boolean;
};

/** True for any TaggedError that also carries the {@link DomainError} fields. */
export function isDomainError(value: unknown): value is DomainError {
  return (
    isTaggedError(value) &&
    "kind" in value &&
    typeof value.kind === "string" &&
    "retryable" in value &&
    typeof value.retryable === "boolean"
  );
}
