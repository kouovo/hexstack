import { TaggedError } from "better-result";

import type { InternalServerError, NotFoundError, NotImplementedError } from "../errors/common.errors";

export class ObjectKeyInvalidError extends TaggedError("ObjectKeyInvalidError")<{
  key: string;
  message: string;
}> {
  readonly kind = "invalid-input";
  readonly retryable = false;
  constructor(key: string) {
    super({
      key,
      message: "Object key must be a relative ASCII path without empty, dot or parent segments (max 1024 characters)",
    });
  }
}

export class ObjectContentTypeInvalidError extends TaggedError("ObjectContentTypeInvalidError")<{
  contentType: string;
  message: string;
}> {
  readonly kind = "invalid-input";
  readonly retryable = false;
  constructor(contentType: string) {
    super({ contentType, message: "Content type must be an ASCII media type without control characters" });
  }
}

export class ObjectMetadataInvalidError extends TaggedError("ObjectMetadataInvalidError")<{
  reason: "invalid-entry" | "too-large";
  message: string;
}> {
  readonly kind = "invalid-input";
  readonly retryable = false;
  constructor(reason: "invalid-entry" | "too-large") {
    super({
      reason,
      message: "Metadata must use non-reserved lowercase header-safe keys and printable ASCII values (max 8 KiB)",
    });
  }
}

export class SignedObjectUrlMethodInvalidError extends TaggedError("SignedObjectUrlMethodInvalidError")<{
  method: string;
  message: string;
}> {
  readonly kind = "invalid-input";
  readonly retryable = false;
  constructor(method: string) {
    super({ method, message: "Signed URL method must be GET or PUT" });
  }
}

export class SignedObjectUrlExpiryInvalidError extends TaggedError("SignedObjectUrlExpiryInvalidError")<{
  expiresInSeconds: number;
  message: string;
}> {
  readonly kind = "invalid-input";
  readonly retryable = false;
  constructor(expiresInSeconds: number) {
    super({ expiresInSeconds, message: "Signed URL expiry must be an integer within 1..3600 seconds" });
  }
}

export type StorageError =
  | ObjectKeyInvalidError
  | ObjectContentTypeInvalidError
  | ObjectMetadataInvalidError
  | SignedObjectUrlMethodInvalidError
  | SignedObjectUrlExpiryInvalidError;

/** Every expected failure an {@link ObjectStoragePort} operation can return. */
export type ObjectStorageError = StorageError | NotFoundError | NotImplementedError | InternalServerError;
