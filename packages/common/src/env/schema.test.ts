import { expect, test } from "vitest";

import { z } from "../zod";
import { serverEnvSchema } from "./schema";

const parseServerEnv = (raw: Record<string, string>) => z.object(serverEnvSchema).parse(raw);

test("strict boolean flags default and parse true/false", () => {
  expect(parseServerEnv({}).SESSION_COOKIE_SECURE).toBe(true);
  expect(parseServerEnv({ SESSION_COOKIE_SECURE: "false" }).SESSION_COOKIE_SECURE).toBe(false);
  expect(parseServerEnv({}).POSTGRES_PREPARE).toBe(true);
  expect(() => parseServerEnv({ POSTGRES_PREPARE: "yes" })).toThrow();
});
