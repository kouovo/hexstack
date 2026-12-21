import { createHash } from "node:crypto";

import type { Redis } from "@app/common/redis";
import { Result } from "better-result";

import type { RateLimiter, RateLimitPolicy } from "../app/ports";
import { RateLimiterUnavailableError } from "../domain/auth.errors";

/** One Lua call, so concurrent replicas cannot over-spend; Redis TIME, so skewed clocks agree. */
const TOKEN_BUCKET = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_ms = tonumber(ARGV[2])
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local state = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(state[1])
local ts = tonumber(state[2])
if tokens == nil then
  tokens = capacity
  ts = now
end
local refilled = math.floor((now - ts) / refill_ms)
if refilled > 0 then
  tokens = math.min(capacity, tokens + refilled)
  ts = ts + refilled * refill_ms
end
if tokens >= capacity then ts = now end
local allowed = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
end
redis.call('HSET', key, 'tokens', tokens, 'ts', ts)
redis.call('PEXPIRE', key, capacity * refill_ms)
return allowed
`;

export function createRedisRateLimiter(redis: Redis): RateLimiter {
  return {
    async consume(policy: RateLimitPolicy, key: string): Promise<Result<boolean, RateLimiterUnavailableError>> {
      // No raw email addresses / client IPs in Redis keys.
      const bucket = createHash("sha256").update(key).digest("hex");
      try {
        const allowed = await redis.eval(TOKEN_BUCKET, 1, `rate-limit:${policy.name}:${bucket}`, policy.capacity, policy.refillIntervalMs);
        return Result.ok(allowed === 1);
      } catch (cause) {
        // Fails closed; the boundary reports the failure once, with the original error as cause.
        return Result.err(new RateLimiterUnavailableError({ policy: policy.name, cause }));
      }
    },
  };
}
