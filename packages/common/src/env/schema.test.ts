import { expect, test } from "vitest";

import { z } from "../zod";
import { serverEnvSchema } from "./schema";

const parseServerEnv = (raw: Record<string, string>) => z.object(serverEnvSchema).parse(raw);

test("strict boolean flags default and parse true/false", () => {
  expect(parseServerEnv({}).SESSION_COOKIE_SECURE).toBe(true);
  expect(parseServerEnv({ SESSION_COOKIE_SECURE: "false" }).SESSION_COOKIE_SECURE).toBe(false);
  expect(parseServerEnv({}).STORAGE_MINIO_USE_SSL).toBe(false);
  expect(parseServerEnv({ STORAGE_MINIO_USE_SSL: "true" }).STORAGE_MINIO_USE_SSL).toBe(true);
  expect(parseServerEnv({}).POSTGRES_PREPARE).toBe(true);
  expect(() => parseServerEnv({ POSTGRES_PREPARE: "yes" })).toThrow();
});

test("the storage bucket rule rejects names outside the shared bucket format", () => {
  expect(parseServerEnv({}).STORAGE_BUCKET).toBe("app");
  expect(parseServerEnv({ STORAGE_BUCKET: "my.bucket-1" }).STORAGE_BUCKET).toBe("my.bucket-1");
  expect(() => parseServerEnv({ STORAGE_BUCKET: "ab" })).toThrow();
  expect(() => parseServerEnv({ STORAGE_BUCKET: "UPPER" })).toThrow();
});
