import { expect, test } from "vitest";

import { resolveStatementTimeoutMs } from "./application-transaction-adapter";

const defaults = { defaultTimeoutMs: 5_000, heavyTimeoutMs: 120_000 };

test("resolves explicit options, heavy/default env values and disabled (0) as undefined", () => {
  expect(resolveStatementTimeoutMs({ statementTimeoutMs: 250 }, defaults)).toBe(250);
  expect(resolveStatementTimeoutMs({ statementTimeoutMs: 0 }, defaults)).toBeUndefined();
  expect(resolveStatementTimeoutMs({}, defaults)).toBe(5_000);
  expect(resolveStatementTimeoutMs({ heavy: true }, defaults)).toBe(120_000);
  expect(resolveStatementTimeoutMs({}, { defaultTimeoutMs: 0, heavyTimeoutMs: 0 })).toBeUndefined();
});
