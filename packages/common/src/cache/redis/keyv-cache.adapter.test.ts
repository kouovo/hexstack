import { Result } from "better-result";
import Keyv from "keyv";
import { expect, test, vi } from "vitest";

import { ConflictError, NotFoundError } from "../../errors/common.errors";
import type { LockPort } from "../../lock/lock.port";
import { InMemoryLockAdapter } from "../../lock/redis/lock.adapter";
import { KeyvCacheAdapter, type SingleFlightOptions } from "./keyv-cache.adapter";
import type { VersionStore } from "./version.store";

function makeCache(overrides: { versions?: VersionStore; lock?: LockPort; keyv?: Keyv; singleFlight?: SingleFlightOptions } = {}) {
  return new KeyvCacheAdapter(overrides.keyv ?? new Keyv(), overrides.versions, overrides.lock, overrides.singleFlight);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A lock that is always held by someone else and never released. */
const alwaysHeld: LockPort = {
  using: async () => {
    throw new Error("not used");
  },
  tryAcquire: async () => undefined,
};

const expectOk = <T, E>(result: Result<T, E>): T => {
  expect(Result.isOk(result)).toBe(true);
  if (Result.isError(result)) throw result.error;
  return result.value;
};

const expectErr = <T, E>(result: Result<T, E>): E => {
  expect(Result.isError(result)).toBe(true);
  if (Result.isOk(result)) throw new Error("expected Err result");
  return result.error;
};

const isUserNotFound = (err: unknown) => err instanceof NotFoundError && err.message === "User not found";

const okLoader = <T>(fn: () => Promise<T> | T) => {
  const load = vi.fn(async () => Result.ok(await fn()));
  return load;
};

const notFoundLoader = (message = "User not found") => vi.fn(async () => Result.err(new NotFoundError(message)));

test("getOrSet caches a value and skips the loader on hit", async () => {
  const cache = makeCache();
  const load = okLoader(() => ({ id: "u1" }));

  await expect(cache.getOrSet("users:u1", load, 60)).resolves.toEqual(Result.ok({ id: "u1" }));
  await expect(cache.getOrSet("users:u1", load, 60)).resolves.toEqual(Result.ok({ id: "u1" }));
  expect(load).toHaveBeenCalledTimes(1);
});

test("entries expire after their TTL", async () => {
  vi.useFakeTimers();
  try {
    const cache = makeCache();
    const load = okLoader(() => "v");
    await cache.getOrSet("k", load, 1);
    vi.advanceTimersByTime(1_001);
    await cache.getOrSet("k", load, 1);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

test("getOrSet caches undefined so a missing key does not reload", async () => {
  const cache = makeCache();
  const load = okLoader(() => undefined);

  await expect(cache.getOrSet("users:missing", load, 60)).resolves.toEqual(Result.ok(undefined));
  await expect(cache.getOrSet("users:missing", load, 60)).resolves.toEqual(Result.ok(undefined));
  expect(load).toHaveBeenCalledTimes(1);
});

test("getOrSet caches NotFoundError and replays it without reloading", async () => {
  const cache = makeCache();
  const load = notFoundLoader();

  await expect(cache.getOrSet("users:ghost", load, 60)).resolves.toSatisfy((result: Result<unknown, NotFoundError>) =>
    Result.isError(result) ? isUserNotFound(result.error) : false,
  );
  await expect(cache.getOrSet("users:ghost", load, 60)).resolves.toSatisfy((result: Result<unknown, NotFoundError>) =>
    Result.isError(result) ? isUserNotFound(result.error) : false,
  );
  expect(load).toHaveBeenCalledTimes(1);
});

test("get hides the empty sentinel", async () => {
  const cache = makeCache();
  await cache.getOrSet("users:missing", async () => Result.ok(undefined), 60);
  await expect(cache.get("users:missing")).resolves.toBeUndefined();
});

test("emptyTtlSeconds: 0 disables negative caching for undefined", async () => {
  const cache = makeCache();
  const load = okLoader(() => undefined);

  await cache.getOrSet("users:missing", load, 60, { emptyTtlSeconds: 0 });
  await cache.getOrSet("users:missing", load, 60, { emptyTtlSeconds: 0 });
  expect(load).toHaveBeenCalledTimes(2);
});

test("emptyTtlSeconds: 0 disables negative caching for NotFoundError", async () => {
  const cache = makeCache();
  const load = notFoundLoader();

  expect(expectErr(await cache.getOrSet("users:ghost", load, 60, { emptyTtlSeconds: 0 }))).toBeInstanceOf(NotFoundError);
  expect(expectErr(await cache.getOrSet("users:ghost", load, 60, { emptyTtlSeconds: 0 }))).toBeInstanceOf(NotFoundError);
  expect(load).toHaveBeenCalledTimes(2);
});

test("non-NotFound Err values are returned uncached", async () => {
  const cache = makeCache();
  const load = vi.fn(async () => Result.err(new ConflictError("conflict")));

  expect(expectErr(await cache.getOrSet("users:u1", load, 60))).toBeInstanceOf(ConflictError);
  expect(expectErr(await cache.getOrSet("users:u1", load, 60))).toBeInstanceOf(ConflictError);
  expect(load).toHaveBeenCalledTimes(2);
});

test("a throwing loader propagates and is not cached", async () => {
  const cache = makeCache();
  const load = okLoader(() => {
    throw new Error("db down");
  });

  await expect(cache.getOrSet("users:u1", load, 60)).rejects.toThrow("db down");
  await expect(cache.getOrSet("users:u1", load, 60)).rejects.toThrow("db down");
  expect(load).toHaveBeenCalledTimes(2);
});

test("delete clears a negative entry so the next load runs", async () => {
  const cache = makeCache();
  const load = notFoundLoader();

  expect(expectErr(await cache.getOrSet("users:u1", load, 60))).toBeInstanceOf(NotFoundError);
  await cache.delete("users:u1");
  expect(expectErr(await cache.getOrSet("users:u1", load, 60))).toBeInstanceOf(NotFoundError);
  expect(load).toHaveBeenCalledTimes(2);
});

test("locked getOrSet loads a missing key only once", async () => {
  const cache = makeCache();
  const load = vi.fn(async () => {
    await sleep(20);
    return Result.err(new NotFoundError("User not found"));
  });

  const results = await Promise.all([
    cache.getOrSet("users:ghost", load, 60, { lock: true }),
    cache.getOrSet("users:ghost", load, 60, { lock: true }),
  ]);

  expect(results.every((result) => Result.isError(result) && isUserNotFound(result.error))).toBe(true);
  expect(load).toHaveBeenCalledTimes(1);
});

test("a locked loader failure propagates once and is not retried by the lock fallback", async () => {
  const cache = makeCache();
  const load = okLoader(() => {
    throw new Error("db down");
  });

  await expect(cache.getOrSet("k", load, 60, { lock: true })).rejects.toThrow("db down");
  expect(load).toHaveBeenCalledTimes(1);
});

test("locked getOrSet runs the loader once for many concurrent misses; waiters see the fill", async () => {
  const cache = makeCache();
  const load = okLoader(async () => {
    await sleep(30);
    return "value";
  });

  const results = await Promise.all(Array.from({ length: 20 }, () => cache.getOrSet("k", load, 60, { lock: true })));

  expect(results.map((result) => expectOk(result))).toEqual(Array.from({ length: 20 }, () => "value"));
  expect(load).toHaveBeenCalledTimes(1);
});

test("waiters return the holder's fill without taking the lock themselves", async () => {
  const keyv = new Keyv();
  const cache = makeCache({ keyv, lock: alwaysHeld });
  const load = okLoader(() => "never");

  const pending = cache.getOrSet("k", load, 60, { lock: true });
  await sleep(15);
  await keyv.set("k", "filled by another replica");

  await expect(pending).resolves.toEqual(Result.ok("filled by another replica"));
  expect(load).not.toHaveBeenCalled();
});

test("a holder that fails releases the lease and a waiter loads instead", async () => {
  const cache = makeCache();
  let calls = 0;
  const load = vi.fn(async () => {
    calls += 1;
    await sleep(20);
    if (calls === 1) throw new Error("db blip");
    return Result.ok("recovered");
  });

  const [first, second] = await Promise.allSettled([
    cache.getOrSet("k", load, 60, { lock: true }),
    cache.getOrSet("k", load, 60, { lock: true }),
  ]);

  expect(first).toMatchObject({ status: "rejected", reason: expect.objectContaining({ message: "db blip" }) });
  expect(second).toEqual({ status: "fulfilled", value: Result.ok("recovered") });
  expect(load).toHaveBeenCalledTimes(2);
});

test("a lock-store error degrades to an unlocked load at once", async () => {
  const lock: LockPort = {
    using: async () => {
      throw new Error("not used");
    },
    tryAcquire: async () => {
      throw new Error("redis down");
    },
  };
  const cache = makeCache({ lock, singleFlight: { waitBudgetMs: 10_000 } });
  const load = okLoader(() => "fresh");

  const started = performance.now();
  await expect(cache.getOrSet("k", load, 60, { lock: true })).resolves.toEqual(Result.ok("fresh"));
  expect(performance.now() - started).toBeLessThan(100);
  await expect(cache.getOrSet("k", load, 60, { lock: true })).resolves.toEqual(Result.ok("fresh"));
  expect(load).toHaveBeenCalledTimes(1);
});

test("an exhausted wait budget degrades to an unlocked load", async () => {
  const cache = makeCache({ lock: alwaysHeld, singleFlight: { waitBudgetMs: 50 } });
  const load = okLoader(() => "fresh");

  await expect(cache.getOrSet("k", load, 60, { lock: true })).resolves.toEqual(Result.ok("fresh"));
  expect(load).toHaveBeenCalledTimes(1);
});

test("a load that outlives its lease returns the value without writing it", async () => {
  const cache = makeCache({ lock: new InMemoryLockAdapter(), singleFlight: { leaseTtlMs: 10 } });
  const load = okLoader(async () => {
    await sleep(30);
    return "value";
  });

  await expect(cache.getOrSet("k", load, 60, { lock: true })).resolves.toEqual(Result.ok("value"));
  await expect(cache.get("k")).resolves.toBeUndefined();
});

test("getOrSetVersioned separates query keys and bumpVersion invalidates the whole namespace", async () => {
  const cache = makeCache();
  const loadA = okLoader(() => ["a"]);
  const loadB = okLoader(() => ["b"]);

  await expect(cache.getOrSetVersioned("todos:list", loadA, 60, { queryKey: "a" })).resolves.toEqual(Result.ok(["a"]));
  await expect(cache.getOrSetVersioned("todos:list", loadB, 60, { queryKey: "b" })).resolves.toEqual(Result.ok(["b"]));
  await cache.getOrSetVersioned("todos:list", loadA, 60, { queryKey: "a" });
  expect(loadA).toHaveBeenCalledTimes(1);

  await cache.bumpVersion("todos:list");
  await cache.getOrSetVersioned("todos:list", loadA, 60, { queryKey: "a" });
  await cache.getOrSetVersioned("todos:list", loadB, 60, { queryKey: "b" });
  expect(loadA).toHaveBeenCalledTimes(2);
  expect(loadB).toHaveBeenCalledTimes(2);
});

test("a fill that started before a bump lands in the old version", async () => {
  const cache = makeCache();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const stale = cache.getOrSetVersioned(
    "todos:list",
    async () => {
      await gate;
      return Result.ok("stale");
    },
    60,
  );
  await new Promise((r) => setTimeout(r, 0));
  await cache.bumpVersion("todos:list");
  release();
  await expect(stale).resolves.toEqual(Result.ok("stale"));

  await expect(cache.getOrSetVersioned("todos:list", async () => Result.ok("fresh"), 60)).resolves.toEqual(Result.ok("fresh"));
});

test("getOrSetVersioned caches NotFoundError", async () => {
  const cache = makeCache();
  const load = notFoundLoader("Todo not found");

  expect(expectErr(await cache.getOrSetVersioned("todos:t1", load, 60, { queryKey: "q" }))).toBeInstanceOf(NotFoundError);
  expect(expectErr(await cache.getOrSetVersioned("todos:t1", load, 60, { queryKey: "q" }))).toBeInstanceOf(NotFoundError);
  expect(load).toHaveBeenCalledTimes(1);
});

test("an unavailable version store bypasses the cache instead of failing the read", async () => {
  const versions: VersionStore = {
    get: async () => {
      throw new Error("redis down");
    },
    incr: async () => 1,
  };
  const cache = makeCache({ versions });
  const load = okLoader(() => "source");

  await expect(cache.getOrSetVersioned("todos:list", load, 60)).resolves.toEqual(Result.ok("source"));
  await expect(cache.getOrSetVersioned("todos:list", load, 60)).resolves.toEqual(Result.ok("source"));
  expect(load).toHaveBeenCalledTimes(2);
});

test("store failures are fail-open: reads miss and writes keep the loaded value", async () => {
  const failing = new Map<string, unknown>();
  failing.get = () => {
    throw new Error("store down");
  };
  failing.set = () => {
    throw new Error("store down");
  };
  const cache = makeCache({ keyv: new Keyv({ store: failing }) });
  const load = okLoader(() => "source");

  await expect(cache.getOrSet("k", load, 60)).resolves.toEqual(Result.ok("source"));
  await expect(cache.getOrSet("k", load, 60)).resolves.toEqual(Result.ok("source"));
  expect(load).toHaveBeenCalledTimes(2);
});
