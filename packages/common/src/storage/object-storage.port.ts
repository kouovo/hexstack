import { Result } from "better-result";

import { inject } from "../di";
import {
  ObjectContentTypeInvalidError,
  ObjectKeyInvalidError,
  ObjectMetadataInvalidError,
  type ObjectStorageError,
  SignedObjectUrlExpiryInvalidError,
  SignedObjectUrlMethodInvalidError,
  type StorageError,
} from "./storage.errors";

// Matches Kouo's storage contract; no SDK types or product-specific file/tenant model.
export type ObjectStorageBody = string | ArrayBuffer | Blob | Uint8Array | ReadableStream<Uint8Array>;
export type ObjectStorageMetadata = Record<string, string>;
export type PutObjectInput = { key: string; body: ObjectStorageBody; contentType?: string; metadata?: ObjectStorageMetadata };
export type StoredObject = {
  key: string;
  bucket?: string;
  contentType?: string;
  etag?: string;
  metadata?: ObjectStorageMetadata;
  /** Object size in bytes. */
  sizeBytes?: number;
};
export type ObjectMetadata = StoredObject & { lastModified?: Date };
export type GetObjectInput = { key: string };
export type DeleteObjectInput = { key: string };
/** Consume or cancel the stream to release resources. */
export type GetObjectResp = ObjectMetadata & { body: Blob | ReadableStream<Uint8Array> };
export type SignedObjectUrlMethod = "GET" | "PUT";
export type CreateSignedObjectUrlInput = { key: string; method: SignedObjectUrlMethod; expiresInSeconds: number; contentType?: string };
/** A bearer credential: never log this URL. Temporary credentials can expire before expiresAt. */
export type SignedObjectUrl = { url: string; method: SignedObjectUrlMethod; expiresAt: Date };

/** Private storage primitives, NOT authorization. Authorize keys in a use case before calling this port. */
export interface ObjectStoragePort {
  createSignedObjectUrl(input: CreateSignedObjectUrlInput): Promise<Result<SignedObjectUrl, ObjectStorageError>>;
  deleteObject(input: DeleteObjectInput): Promise<Result<void, ObjectStorageError>>;
  getObject(input: GetObjectInput): Promise<Result<GetObjectResp, ObjectStorageError>>;
  headObject(input: GetObjectInput): Promise<Result<ObjectMetadata, ObjectStorageError>>;
  putObject(input: PutObjectInput): Promise<Result<StoredObject, ObjectStorageError>>;
}

export const OBJECT_STORAGE_PORT = Symbol.for("OBJECT_STORAGE_PORT");
export const injectObjectStorage = () => inject(OBJECT_STORAGE_PORT);

/** Portable relative keys. Reject traversal/ambiguous URL paths consistently for both drivers. */
export function parseObjectKey(key: string): Result<string, ObjectKeyInvalidError> {
  if (
    !key ||
    key.length > 1024 ||
    !/^[A-Za-z0-9._/-]+$/.test(key) ||
    key.split("/").some((part) => !part || part === "." || part === "..")
  ) {
    return Result.err(new ObjectKeyInvalidError(key));
  }
  return Result.ok(key);
}

/** Rejects content types and metadata headers outside the portable header-safe subset (max 8 KiB metadata). */
export function parseObjectHeaders(input: {
  contentType?: string;
  metadata?: ObjectStorageMetadata;
}): Result<void, ObjectContentTypeInvalidError | ObjectMetadataInvalidError> {
  if (
    input.contentType !== undefined &&
    (input.contentType.length > 255 || !/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+(?:;[ -~]+)?$/.test(input.contentType))
  ) {
    return Result.err(new ObjectContentTypeInvalidError(input.contentType));
  }
  const entries = Object.entries(input.metadata ?? {});
  if (
    entries.some(
      ([key, value]) =>
        !/^[a-z0-9][a-z0-9-]*$/.test(key) ||
        /^(content-|x-amz-)/.test(key) ||
        ["cache-control", "expires", "etag", "last-modified"].includes(key) ||
        typeof value !== "string" ||
        !/^[\x20-\x7E]*$/.test(value),
    )
  ) {
    return Result.err(new ObjectMetadataInvalidError("invalid-entry"));
  }
  if (JSON.stringify(input.metadata ?? {}).length > 8192) return Result.err(new ObjectMetadataInvalidError("too-large"));
  return Result.ok();
}

/** Validates every input field of {@link ObjectStoragePort.createSignedObjectUrl}. */
export function parseSignedObjectUrlInput(input: CreateSignedObjectUrlInput): Result<void, StorageError> {
  return Result.gen(function* () {
    yield* parseObjectKey(input.key);
    yield* parseObjectHeaders(input);
    yield* parseSignedObjectUrlOptions(input.method, input.expiresInSeconds);
    return Result.ok();
  });
}

/** Also used by CLI before resolving a provider. */
export function parseSignedObjectUrlOptions(
  method: string,
  expiresInSeconds: number,
): Result<SignedObjectUrlMethod, SignedObjectUrlMethodInvalidError | SignedObjectUrlExpiryInvalidError> {
  if (method !== "GET" && method !== "PUT") return Result.err(new SignedObjectUrlMethodInvalidError(method));
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > 3600) {
    return Result.err(new SignedObjectUrlExpiryInvalidError(expiresInSeconds));
  }
  return Result.ok(method);
}
