import { defineEvent } from "@millstream/cqrs";
import { Result } from "better-result";
import { expect, test, vi } from "vitest";

import type { JobHandler } from "../queue/queue.port";
import { z } from "../zod";
import { registerOutboxWorkers } from "./outbox-workers";
import { subscribe } from "./subscription";

const ThingDone = defineEvent("test.thing-done.v1", z.object({ id: z.string(), at: z.coerce.date<Date>() }));

function setup(...subscriptions: Parameters<typeof registerOutboxWorkers>[0]) {
  const workers = new Map<string, JobHandler>();
  const dispatcher = {
    enqueue: vi.fn(),
    registerJob: vi.fn((name: string, handler: JobHandler) => void workers.set(name, handler)),
    scheduleRepeat: vi.fn(),
    unscheduleRepeat: vi.fn(),
    close: vi.fn(async () => {}),
  };
  registerOutboxWorkers(subscriptions, dispatcher);
  return { workers };
}

test("a worker parses the JSON payload with the event schema and passes the event id as meta", async () => {
  const handler = vi.fn();
  const s = setup(subscribe(ThingDone, "thing.notify", handler));
  const at = new Date("2024-01-01T00:00:00.000Z");

  await expect(
    s.workers.get("thing.notify")!({ eventId: "event_1", correlationId: "corr_1", payload: { id: "t1", at: at.toISOString() } }),
  ).resolves.toEqual(Result.ok());

  expect(handler).toHaveBeenCalledExactlyOnceWith({ id: "t1", at }, { id: "event_1", correlationId: "corr_1" });
});

test("an invalid payload fails the job instead of reaching the handler", async () => {
  const handler = vi.fn();
  const s = setup(subscribe(ThingDone, "thing.notify", handler));

  await expect(s.workers.get("thing.notify")!({ eventId: "event_1", payload: { id: 1 } })).rejects.toThrow();
  expect(handler).not.toHaveBeenCalled();
});

test("subscription names are queue names and must be unique", () => {
  expect(() =>
    setup(
      subscribe(ThingDone, "thing.notify", () => {}),
      subscribe(ThingDone, "thing.notify", () => {}),
    ),
  ).toThrow("already registered");
});
