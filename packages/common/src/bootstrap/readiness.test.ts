import { Result } from "better-result";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { createTestDatabase, type TestDatabase } from "../db/testing";
import { defineIntegrationEvent } from "../ddd";
import { OUTBOX_TABLE } from "../events";
import { z } from "../zod";
import { createReadinessChecker } from "./readiness";

const SampleEvent = defineIntegrationEvent("sample.ready.v1", z.object({ ok: z.boolean() }));

let testDb: TestDatabase;

beforeAll(async () => {
  testDb = await createTestDatabase();
});

beforeEach(async () => {
  await testDb.exec(`DELETE FROM ${OUTBOX_TABLE}`);
});

afterAll(async () => {
  await testDb.close();
});

describe("createReadinessChecker", () => {
  test("reports ok with outbox backlog stats when postgres and redis succeed", async () => {
    await testDb.runInTx(async () =>
      Result.ok({
        value: undefined,
        integrationEvents: [SampleEvent.create({ ok: true })],
      }),
    );

    const check = createReadinessChecker({
      db: testDb.db,
      redis: { ping: vi.fn(async () => "PONG") },
    });

    const report = await check();
    expect(report.status).toBe("ok");
    expect(report.checks).toEqual({ postgres: "ok", redis: "ok" });
    expect(report.outbox?.pending).toBe(1);
    expect(report.outbox?.oldestAgeSeconds).toBeGreaterThanOrEqual(0);
  });

  test("reports degraded when redis fails without leaking error details", async () => {
    const check = createReadinessChecker({
      db: testDb.db,
      redis: { ping: vi.fn(async () => Promise.reject(new Error("connect ECONNREFUSED 10.0.0.9:6379"))) },
    });

    const report = await check();
    expect(report.status).toBe("degraded");
    expect(report.checks).toEqual({ postgres: "ok", redis: "error" });
    expect(JSON.stringify(report)).not.toContain("ECONNREFUSED");
  });
});
