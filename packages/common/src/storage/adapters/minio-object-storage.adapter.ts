import { Readable } from "node:stream";

import { Result } from "better-result";
import { Client } from "minio";

import { InternalServerError, NotFoundError } from "../../errors/common.errors";
import { isValidStorageBucket } from "../bucket-name";
import {
  type CreateSignedObjectUrlInput,
  type DeleteObjectInput,
  type GetObjectInput,
  type GetObjectResp,
  type ObjectMetadata,
  type ObjectStorageBody,
  type ObjectStorageMetadata,
  type ObjectStoragePort,
  type PutObjectInput,
  parseObjectHeaders,
  parseObjectKey,
  parseSignedObjectUrlInput,
  type SignedObjectUrl,
  type StoredObject,
} from "../object-storage.port";
import type { ObjectStorageError } from "../storage.errors";
import { StorageBucketInvalidError, StorageEndpointInvalidError, StorageTlsMismatchError } from "./storage-configuration.errors";

export type MinioObjectStorageOptions = {
  accessKey: string;
  bucket: string;
  endPoint: string;
  secretKey: string;
  port?: number;
  region?: string;
  useSSL?: boolean;
};
type StorageClient = Pick<Client, "presignedGetObject" | "presignedPutObject" | "removeObject" | "getObject" | "statObject" | "putObject">;

/** Same driver/API as Kouo. The MinIO SDK also works with other compatible private S3 endpoints. */
export class MinioObjectStorageAdapter implements ObjectStoragePort {
  private readonly client: StorageClient;
  private readonly bucket: string;

  constructor(options: MinioObjectStorageOptions, client?: StorageClient) {
    this.bucket = options.bucket;
    if (!isValidStorageBucket(this.bucket)) throw new StorageBucketInvalidError(this.bucket);
    let url: URL;
    try {
      url = new URL(options.endPoint.includes("://") ? options.endPoint : `${options.useSSL ? "https" : "http"}://${options.endPoint}`);
    } catch (cause) {
      throw new StorageEndpointInvalidError("invalid-url", { cause });
    }
    if (!["http:", "https:"].includes(url.protocol) || url.pathname !== "/" || url.username || url.password || url.search || url.hash) {
      throw new StorageEndpointInvalidError("invalid-origin");
    }
    if (options.useSSL !== undefined && options.useSSL !== (url.protocol === "https:")) {
      throw new StorageTlsMismatchError(options.useSSL, url.protocol);
    }
    this.client =
      client ??
      new Client({
        endPoint: url.hostname,
        port: options.port ?? (url.port ? Number(url.port) : undefined),
        accessKey: options.accessKey,
        secretKey: options.secretKey,
        region: options.region,
        useSSL: url.protocol === "https:",
      });
  }

  async createSignedObjectUrl(input: CreateSignedObjectUrlInput): Promise<Result<SignedObjectUrl, ObjectStorageError>> {
    const validated = parseSignedObjectUrlInput(input);
    if (Result.isError(validated)) return Result.err(validated.error);
    try {
      const url =
        input.method === "GET"
          ? await this.client.presignedGetObject(this.bucket, input.key, input.expiresInSeconds, {
              "response-content-disposition": "attachment",
            })
          : await this.client.presignedPutObject(this.bucket, input.key, input.expiresInSeconds);
      // These are bearer URLs. PUT signing does not enforce contentType, size or one-time use.
      return Result.ok({ method: input.method, url, expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000) });
    } catch (error) {
      return Result.err(failure("Failed to sign object URL", error));
    }
  }

  async putObject(input: PutObjectInput): Promise<Result<StoredObject, ObjectStorageError>> {
    const key = parseObjectKey(input.key);
    if (Result.isError(key)) return Result.err(key.error);
    const headersResult = parseObjectHeaders(input);
    if (Result.isError(headersResult)) return Result.err(headersResult.error);
    try {
      const { body, sizeBytes } = toPutBody(input.body);
      const headers = {
        ...Object.fromEntries(Object.entries(input.metadata ?? {}).map(([name, value]) => [`X-Amz-Meta-${name}`, value])),
        ...(input.contentType ? { "Content-Type": input.contentType } : {}),
      };
      const result = await this.client.putObject(this.bucket, key.value, body, sizeBytes, headers);
      return Result.ok({
        key: key.value,
        bucket: this.bucket,
        contentType: input.contentType,
        metadata: input.metadata,
        etag: result.etag,
        sizeBytes,
      });
    } catch (error) {
      return Result.err(failure("Failed to put object", error));
    }
  }

  async headObject(input: GetObjectInput): Promise<Result<ObjectMetadata, ObjectStorageError>> {
    const key = parseObjectKey(input.key);
    if (Result.isError(key)) return Result.err(key.error);
    return this.statObject(key.value);
  }

  async getObject(input: GetObjectInput): Promise<Result<GetObjectResp, ObjectStorageError>> {
    const key = parseObjectKey(input.key);
    if (Result.isError(key)) return Result.err(key.error);
    const metadata = await this.statObject(key.value);
    if (Result.isError(metadata)) return Result.err(metadata.error);
    try {
      const stream = await this.client.getObject(this.bucket, key.value);
      return Result.ok({ ...metadata.value, body: Readable.toWeb(stream) as ReadableStream<Uint8Array> });
    } catch (error) {
      if (isMissing(error)) return Result.err(new NotFoundError("Object not found"));
      return Result.err(failure("Failed to get object", error));
    }
  }

  async deleteObject(input: DeleteObjectInput): Promise<Result<void, ObjectStorageError>> {
    const key = parseObjectKey(input.key);
    if (Result.isError(key)) return Result.err(key.error);
    try {
      await this.client.removeObject(this.bucket, key.value);
      return Result.ok();
    } catch (error) {
      return Result.err(failure("Failed to delete object", error));
    }
  }

  /** Reads object metadata; the key must already be validated. */
  private async statObject(key: string): Promise<Result<ObjectMetadata, ObjectStorageError>> {
    try {
      const info = await this.client.statObject(this.bucket, key);
      const headers = Object.fromEntries(Object.entries(info.metaData).map(([name, value]) => [name.toLowerCase(), String(value)]));
      const metadata: ObjectStorageMetadata = {};
      for (const [name, value] of Object.entries(headers)) {
        if (name.startsWith("x-amz-meta-")) metadata[name.slice(11)] = value;
        else if (
          name !== "content-type" &&
          name !== "cache-control" &&
          name !== "content-disposition" &&
          name !== "content-encoding" &&
          name !== "content-language" &&
          name !== "expires"
        )
          metadata[name] = value;
      }
      return Result.ok({
        key,
        bucket: this.bucket,
        contentType: headers["content-type"],
        metadata,
        etag: info.etag,
        sizeBytes: info.size,
        lastModified: info.lastModified,
      });
    } catch (error) {
      if (isMissing(error)) return Result.err(new NotFoundError("Object not found"));
      return Result.err(failure("Failed to read object metadata", error));
    }
  }
}

function toPutBody(body: ObjectStorageBody): { body: Buffer | string | Readable; sizeBytes?: number } {
  if (typeof body === "string") return { body, sizeBytes: Buffer.byteLength(body) };
  if (body instanceof Uint8Array) return { body: Buffer.from(body), sizeBytes: body.byteLength };
  if (body instanceof ArrayBuffer) return { body: Buffer.from(body), sizeBytes: body.byteLength };
  if (body instanceof Blob) return { body: Readable.fromWeb(body.stream()), sizeBytes: body.size };
  return { body: Readable.fromWeb(body) };
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error.code === "NoSuchKey" || error.code === "NotFound");
}

function failure(message: string, cause: unknown): InternalServerError {
  // Do not expose backend addresses, credentials or raw provider messages to callers.
  return new InternalServerError(message, cause instanceof Error ? cause : undefined);
}
