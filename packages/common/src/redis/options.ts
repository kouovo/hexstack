import type { RedisOptions } from "ioredis";

import { env } from "../env";

/** Read lazily: importing this package must not fail just because REDIS_URL is unset (tests, type-only users). */
export function getRedisUrl(): string {
  const url = env.REDIS_URL;
  if (!url) {
    throw new Error("REDIS_URL is not set. It is required for the BullMQ queue, the outbox relay schedule and rate limiting.");
  }
  return url;
}

/** Parses REDIS_URL into ioredis options; the URL path is the database index (default 0). */
export function getRedisOptions(): RedisOptions {
  return parseRedisUrl(getRedisUrl());
}

/**
 * Parses a `redis://` or `rediss://` URL into ioredis options.
 * The optional path is the database index (a non-negative integer); anything else is a configuration error.
 */
export function parseRedisUrl(url: string): RedisOptions {
  const parsed = new URL(url);
  const dbRaw = parsed.pathname.length > 1 ? parsed.pathname.slice(1) : "0";
  if (!/^\d+$/.test(dbRaw)) {
    throw new Error(`Invalid REDIS_URL: database path must be a non-negative integer, got "${parsed.pathname}"`);
  }
  const opts: RedisOptions = {
    host: parsed.hostname || undefined,
    port: parsed.port ? Number(parsed.port) : 6379,
    db: Number(dbRaw),
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
  };
  if (parsed.protocol === "rediss:") {
    opts.tls = {};
  }
  return opts;
}
