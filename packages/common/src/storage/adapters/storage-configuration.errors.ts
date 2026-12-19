import { TaggedError } from "better-result";

/** Startup/configuration faults, excluded from the public error catalog. */
export class StorageBucketInvalidError extends TaggedError("StorageBucketInvalidError")<{
  bucket: string;
  message: string;
}> {
  readonly kind = "internal";
  readonly retryable = false;
  constructor(bucket: string) {
    super({ bucket, message: "Storage bucket is invalid" });
  }
}

export class StorageEndpointInvalidError extends TaggedError("StorageEndpointInvalidError")<{
  reason: "invalid-url" | "invalid-origin";
  message: string;
  cause?: unknown;
}> {
  readonly kind = "internal";
  readonly retryable = false;
  constructor(reason: "invalid-url" | "invalid-origin", options?: { cause?: unknown }) {
    super({
      reason,
      message: "Storage endpoint must be an HTTP(S) origin without credentials or a path",
      cause: options?.cause,
    });
  }
}

export class StorageTlsMismatchError extends TaggedError("StorageTlsMismatchError")<{
  useSSL: boolean;
  protocol: string;
  message: string;
}> {
  readonly kind = "internal";
  readonly retryable = false;
  constructor(useSSL: boolean, protocol: string) {
    super({ useSSL, protocol, message: "STORAGE_MINIO_USE_SSL must match the storage endpoint scheme" });
  }
}
