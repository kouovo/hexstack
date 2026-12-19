import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import { Result } from "better-result";

import { InternalServerError, NotFoundError, NotImplementedError } from "../../errors/common.errors";
import { isValidStorageBucket } from "../bucket-name";
import {
  type CreateSignedObjectUrlInput,
  type DeleteObjectInput,
  type GetObjectInput,
  type GetObjectResp,
  type ObjectMetadata,
  type ObjectStorageBody,
  type ObjectStoragePort,
  type PutObjectInput,
  parseObjectHeaders,
  parseObjectKey,
  parseSignedObjectUrlInput,
  type SignedObjectUrl,
  type StoredObject,
} from "../object-storage.port";
import type { ObjectStorageError } from "../storage.errors";
import { StorageBucketInvalidError } from "./storage-configuration.errors";

export type LocalObjectStorageOptions = { bucket?: string; rootDir?: string };
type Sidecar = Pick<PutObjectInput, "contentType" | "metadata">;

/** Server-owned local files, useful for development. No public file server or filesystem URL signing. */
export class LocalObjectStorageAdapter implements ObjectStoragePort {
  private readonly rootDir: string;
  private readonly bucket: string;

  constructor(options: LocalObjectStorageOptions = {}) {
    this.bucket = options.bucket ?? "app";
    if (!isValidStorageBucket(this.bucket)) throw new StorageBucketInvalidError(this.bucket);
    this.rootDir = resolve(options.rootDir ?? ".app-storage", this.bucket);
  }

  /** Callers validate the key once; this maps an already-validated key to opaque flat file names. */
  private paths(key: string) {
    // Opaque flat names: object 'a' and 'a/b' can coexist, and key segments never become filesystem paths.
    const id = createHash("sha256").update(key).digest("hex");
    return { data: resolve(this.rootDir, "objects", id), metadata: resolve(this.rootDir, "metadata", `${id}.json`) };
  }

  async createSignedObjectUrl(input: CreateSignedObjectUrlInput): Promise<Result<SignedObjectUrl, ObjectStorageError>> {
    const validated = parseSignedObjectUrlInput(input);
    if (Result.isError(validated)) return Result.err(validated.error);
    return Result.err(new NotImplementedError("Signed object URLs require the minio driver; local storage is not an HTTP server"));
  }

  async putObject(input: PutObjectInput): Promise<Result<StoredObject, ObjectStorageError>> {
    const key = parseObjectKey(input.key);
    if (Result.isError(key)) return Result.err(key.error);
    const headers = parseObjectHeaders(input);
    if (Result.isError(headers)) return Result.err(headers.error);
    const paths = this.paths(key.value);
    const suffix = `.tmp-${randomUUID()}`;
    const temporaryData = paths.data + suffix;
    const temporaryMetadata = paths.metadata + suffix;
    try {
      await mkdir(dirname(paths.data), { recursive: true, mode: 0o700 });
      await mkdir(dirname(paths.metadata), { recursive: true, mode: 0o700 });
      let sizeBytes = 0;
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          sizeBytes += chunk.byteLength;
          done(null, chunk);
        },
      });
      await pipeline(await toReadable(input.body), counter, createWriteStream(temporaryData, { flags: "wx", mode: 0o600 }));
      const metadata: Sidecar = { contentType: input.contentType, metadata: input.metadata };
      await writeFile(temporaryMetadata, JSON.stringify(metadata), { flag: "wx", mode: 0o600 });
      // Individual renames are atomic; the data/sidecar pair is NOT a cross-file transaction.
      // A failed input stream never truncates the existing object. Use S3 for durable/shared storage.
      await rename(temporaryData, paths.data);
      await rename(temporaryMetadata, paths.metadata);
      return Result.ok({ bucket: this.bucket, key: key.value, ...metadata, sizeBytes });
    } catch (error) {
      return Result.err(new InternalServerError("Failed to put object", error));
    } finally {
      await Promise.all([temporaryData, temporaryMetadata].map((path) => rm(path, { force: true })));
    }
  }

  async headObject(input: GetObjectInput): Promise<Result<ObjectMetadata, ObjectStorageError>> {
    const key = parseObjectKey(input.key);
    if (Result.isError(key)) return Result.err(key.error);
    return this.readMetadata(key.value);
  }

  async getObject(input: GetObjectInput): Promise<Result<GetObjectResp, ObjectStorageError>> {
    const key = parseObjectKey(input.key);
    if (Result.isError(key)) return Result.err(key.error);
    const metadata = await this.readMetadata(key.value);
    if (Result.isError(metadata)) return Result.err(metadata.error);
    try {
      const stream = createReadStream(this.paths(key.value).data);
      // Cancellation of the web stream destroys its Node stream too.
      return Result.ok({ ...metadata.value, body: Readable.toWeb(stream) as ReadableStream<Uint8Array> });
    } catch (error) {
      return Result.err(new InternalServerError("Failed to get object", error));
    }
  }

  async deleteObject(input: DeleteObjectInput): Promise<Result<void, ObjectStorageError>> {
    const key = parseObjectKey(input.key);
    if (Result.isError(key)) return Result.err(key.error);
    const paths = this.paths(key.value);
    try {
      await Promise.all([paths.data, paths.metadata].map((path) => rm(path, { force: true })));
      return Result.ok();
    } catch (error) {
      return Result.err(new InternalServerError("Failed to delete object", error));
    }
  }

  /** Reads the data file's stat and its optional metadata sidecar; the key must already be validated. */
  private async readMetadata(key: string): Promise<Result<ObjectMetadata, ObjectStorageError>> {
    const paths = this.paths(key);
    try {
      const info = await stat(paths.data);
      let sidecar: Sidecar = {};
      try {
        sidecar = JSON.parse(await readFile(paths.metadata, "utf8")) as Sidecar;
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
      return Result.ok({ bucket: this.bucket, key, ...sidecar, sizeBytes: info.size, lastModified: info.mtime });
    } catch (error) {
      if (isMissing(error)) return Result.err(new NotFoundError("Object not found"));
      return Result.err(new InternalServerError("Failed to read object metadata", error));
    }
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function toReadable(body: ObjectStorageBody): Promise<Readable> {
  if (body instanceof ReadableStream) return Readable.fromWeb(body);
  if (body instanceof Blob) return Readable.fromWeb(body.stream());
  if (typeof body === "string") return Readable.from([Buffer.from(body, "utf8")]);
  if (body instanceof ArrayBuffer) return Readable.from([Buffer.from(body)]);
  return Readable.from([Buffer.from(body)]);
}
