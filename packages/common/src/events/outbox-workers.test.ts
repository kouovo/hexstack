import { Result } from "better-result";
import { expect, test, vi } from "vitest";

import { defineIntegrationEvent } from "../ddd/events";
import type { JobHandler } from "../queue/queue.port";
import { z } from "../zod";
import { registerIntegrationWorkers } from "./outbox-workers";
import { subscribeIntegration } from "./subscription";

const ThingDone = defineIntegrationEvent("test.thing-done.v1", z.object({ id: z.string(), at: z.coerce.date<Date>() }));

function setup(...subscriptions: Parameters<typeof registerIntegrationWorkers>[0]) {
  const workers = new Map<string, JobHandler>();
  const dispatcher = {
    enqueue: vi.fn(),
    registerJob: vi.fn((name: string, handler: JobHandler) => void workers.set(name, handler)),
    scheduleRepeat: vi.fn(),
    unscheduleRepeat: vi.fn(),
    close: vi.fn(async () => {}),
  };
  registerIntegrationWorkers(subscriptions, dispatcher);
  return { workers };
}

test("a worker parses the JSON payload with the integration event schema and passes eventId as meta", async () => {
  const handler = vi.fn();
  const s = setup(subscribeIntegration(ThingDone, "thing.notify", handler));
  const at = new Date("2024-01-01T00:00:00.000Z");

  await expect(
    s.workers.get("thing.notify")!({ eventId: "event_1", correlationId: "corr_1", payload: { id: "t1", at: at.toISOString() } }),
  ).resolves.toEqual(Result.ok());

  expect(handler).toHaveBeenCalledExactlyOnceWith({ id: "t1", at }, { id: "event_1", correlationId: "corr_1" });
});

test("an invalid payload fails the job instead of reaching the handler", async () => {
  const handler = vi.fn();
  const s = setup(subscribeIntegration(ThingDone, "thing.notify", handler));

  await expect(s.workers.get("thing.notify")!({ eventId: "event_1", payload: { id: 1 } })).rejects.toThrow();
  expect(handler).not.toHaveBeenCalled();
});

test("subscription names are queue names and must be unique", () => {
  expect(() =>
    setup(
      subscribeIntegration(ThingDone, "thing.notify", () => {}),
      subscribeIntegration(ThingDone, "thing.notify", () => {}),
    ),
  ).toThrow("already registered");
});
