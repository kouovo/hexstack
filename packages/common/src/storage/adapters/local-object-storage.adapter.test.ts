import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Result } from "better-result";
import { afterEach, beforeEach, expect, test } from "vitest";

import { NotFoundError } from "../../errors/common.errors";
import { ObjectContentTypeInvalidError, ObjectKeyInvalidError } from "../storage.errors";
import { LocalObjectStorageAdapter } from "./local-object-storage.adapter";
import { StorageBucketInvalidError } from "./storage-configuration.errors";

let rootDir: string;
let storage: LocalObjectStorageAdapter;

beforeEach(async () => {
  rootDir = await mkdtemp(join(tmpdir(), "local-storage-"));
  storage = new LocalObjectStorageAdapter({ bucket: "test-bucket", rootDir });
});
afterEach(async () => {
  await rm(rootDir, { recursive: true, force: true });
});

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

const errOf = <T, E>(result: Result<T, E>): E => {
  if (Result.isOk(result)) throw new Error("expected Err result");
  return result.error;
};

test("put, head, get and delete round-trip an object with metadata", async () => {
  const stored = ok(
    await storage.putObject({
      key: "reports/2024/plan.txt",
      body: "hello",
      contentType: "text/plain",
      metadata: { author: "ada" },
    }),
  );
  expect(stored).toMatchObject({ key: "reports/2024/plan.txt", contentType: "text/plain", metadata: { author: "ada" }, sizeBytes: 5 });

  const head = ok(await storage.headObject({ key: "reports/2024/plan.txt" }));
  expect(head).toMatchObject({ key: "reports/2024/plan.txt", contentType: "text/plain", metadata: { author: "ada" }, sizeBytes: 5 });
  expect(head.lastModified).toBeInstanceOf(Date);

  const { body, ...metadata } = ok(await storage.getObject({ key: "reports/2024/plan.txt" }));
  expect(metadata).toMatchObject({ key: "reports/2024/plan.txt", sizeBytes: 5 });
  expect(await new Response(body).text()).toBe("hello");

  expect(await storage.deleteObject({ key: "reports/2024/plan.txt" })).toEqual(Result.ok());
  expect(errOf(await storage.headObject({ key: "reports/2024/plan.txt" }))).toBeInstanceOf(NotFoundError);
  expect(await storage.deleteObject({ key: "reports/2024/plan.txt" })).toEqual(Result.ok());
});

test("invalid keys and headers are rejected before touching the filesystem", async () => {
  expect(errOf(await storage.putObject({ key: "../escape", body: "x" }))).toBeInstanceOf(ObjectKeyInvalidError);
  expect(errOf(await storage.headObject({ key: "" }))).toBeInstanceOf(ObjectKeyInvalidError);
  expect(errOf(await storage.putObject({ key: "ok", body: "x", contentType: "bad type" }))).toBeInstanceOf(ObjectContentTypeInvalidError);
});

test("the configured bucket name is validated with the shared bucket rule", () => {
  expect(() => new LocalObjectStorageAdapter({ bucket: "AB" })).toThrow(StorageBucketInvalidError);
});
