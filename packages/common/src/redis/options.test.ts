import { expect, test } from "vitest";

import { parseRedisUrl } from "./options";

test("parses host, port, database, credentials and TLS from a redis URL", () => {
  expect(parseRedisUrl("redis://user:secret@redis.internal:6380/4")).toEqual({
    host: "redis.internal",
    port: 6380,
    db: 4,
    username: "user",
    password: "secret",
  });
  expect(parseRedisUrl("rediss://cache.internal")).toEqual({
    host: "cache.internal",
    port: 6379,
    db: 0,
    username: undefined,
    password: undefined,
    tls: {},
  });
});

test("rejects a non-integer database path instead of silently using db 0", () => {
  expect(() => parseRedisUrl("redis://localhost:6379/abc")).toThrow(/database path must be a non-negative integer/);
  expect(() => parseRedisUrl("redis://localhost:6379/1/2")).toThrow(/database path must be a non-negative integer/);
});
