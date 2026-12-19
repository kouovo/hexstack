import { expect, test } from "vitest";

import { jitteredTtlSeconds } from "./jittered-ttl";

test("is deterministic for a supplied random value and spreads ±10% by default", () => {
  expect(jitteredTtlSeconds(30, 0)).toBe(27);
  expect(jitteredTtlSeconds(30, 0.5)).toBe(30);
  expect(jitteredTtlSeconds(30, 1)).toBe(33);
  expect(jitteredTtlSeconds(30, 0.5, 0.5)).toBe(30);
  expect(jitteredTtlSeconds(30, 1, 0.5)).toBe(45);
});

test("never returns less than one second", () => {
  expect(jitteredTtlSeconds(1, 0)).toBe(1);
});
