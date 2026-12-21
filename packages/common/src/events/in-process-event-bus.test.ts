import { defineEvent, type EventBus } from "@millstream/cqrs";
import { expect, test, vi } from "vitest";

import { z } from "../zod";
import { createInProcessEventBus } from "./in-process-event-bus";
import { subscribe } from "./subscription";
import { mergeEventSubscriptions } from "./subscriptions";

const ThingHappened = defineEvent("test.thing-happened.v1", z.object({ id: z.string(), at: z.coerce.date<Date>() }));
const OtherThing = defineEvent("test.other-thing.v1", z.object({ id: z.string() }));

const calls: string[] = [];

function setup() {
  calls.length = 0;
  let busRef: EventBus | undefined;

  const onThing = vi.fn((event: { id: string; at: Date }): void | Promise<void> => void calls.push(`thing:${event.id}`));
  const onThingToo = vi.fn(async (event: { id: string; at: Date }) => {
    calls.push(`thing-too:${event.id}`);
    // Re-entrant publish: does not wait for its own delivery.
    await busRef?.publishMany([OtherThing.of({ id: event.id })]);
    calls.push(`thing-too-done:${event.id}`);
  });
  const onOther = vi.fn((event: { id: string }): void | Promise<void> => void calls.push(`other:${event.id}`));

  const { bus, close } = createInProcessEventBus([
    subscribe(ThingHappened, "thing", onThing),
    subscribe(ThingHappened, "thing-too", onThingToo),
    subscribe(OtherThing, "other", onOther),
  ]);

  return {
    bus,
    close,
    enableReentrantPublish: () => {
      busRef = bus;
    },
    onThing,
    onThingToo,
    onOther,
  };
}

test("publishMany resolves after every subscribed handler ran; payloads are validated and coerced", async () => {
  const s = setup();
  const at = new Date("2024-01-01T00:00:00.000Z");
  await s.bus.publishMany([ThingHappened.of({ id: "t1", at }, { uuid: "event_1" })]);

  expect(s.onThing).toHaveBeenCalledExactlyOnceWith({ id: "t1", at }, { id: "event_1", correlationId: undefined });
  expect(s.onThing.mock.calls[0]![0].at).toBeInstanceOf(Date);
  expect(s.onThingToo).toHaveBeenCalledOnce();
  expect(s.onOther).not.toHaveBeenCalled();
  await s.close();
});

test("an invalid payload rejects the whole batch before anything is delivered", async () => {
  const s = setup();
  await expect(s.bus.publishMany([OtherThing.of({ id: "o1" }), ThingHappened.of({ id: 1 as never, at: new Date() })])).rejects.toThrow();
  expect(s.onThing).not.toHaveBeenCalled();
  expect(s.onOther).not.toHaveBeenCalled();
  await s.close();
});

test("a failing handler is dropped: the others still run and publish resolves", async () => {
  const s = setup();
  s.onThing.mockImplementationOnce(() => {
    throw new Error("boom");
  });
  await expect(s.bus.publishMany([ThingHappened.of({ id: "t1", at: new Date() })])).resolves.toBeDefined();
  expect(s.onThingToo).toHaveBeenCalledOnce();

  await s.bus.publishMany([ThingHappened.of({ id: "t2", at: new Date() })]);
  expect(s.onThing).toHaveBeenCalledTimes(2);
  await s.close();
});

test("events published from a handler are delivered without deadlocking", async () => {
  const s = setup();
  s.enableReentrantPublish();
  await s.bus.publishMany([ThingHappened.of({ id: "t1", at: new Date() })]);
  await vi.waitFor(() => expect(s.onOther).toHaveBeenCalledOnce());
  expect(calls).toContain("thing-too-done:t1");
  await s.close();
});

test("nothing is serialized: handlers run concurrently with themselves, across event types, batches and publishes", async () => {
  const s = setup();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  s.onThing.mockImplementation(async (event) => {
    calls.push(`start:${event.id}`);
    await gate;
  });
  s.onOther.mockImplementation(() => gate);
  const first = s.bus.publishMany([
    ThingHappened.of({ id: "t1", at: new Date() }),
    OtherThing.of({ id: "o1" }),
    ThingHappened.of({ id: "t2", at: new Date() }),
  ]);
  const second = s.bus.publishMany([ThingHappened.of({ id: "t3", at: new Date() })]);
  await vi.waitFor(() => {
    expect(s.onThing).toHaveBeenCalledTimes(3);
    expect(s.onOther).toHaveBeenCalledOnce();
  });
  release();
  await Promise.all([first, second]);
  await s.close();
});

test("after close, publishing rejects and delivers nothing", async () => {
  const s = setup();
  await s.close();
  await expect(s.bus.publishMany([ThingHappened.of({ id: "t1", at: new Date() })])).rejects.toThrow();
  expect(s.onThing).not.toHaveBeenCalled();
});

test("subscription names are unique across bounded contexts", () => {
  const a = { inProcess: [subscribe(ThingHappened, "thing", () => {})] };
  const b = { inProcess: [subscribe(OtherThing, "thing", () => {})] };
  expect(() => mergeEventSubscriptions([a, b])).toThrow(/thing/);
  expect(mergeEventSubscriptions([a, { outbox: [subscribe(OtherThing, "thing", () => {})] }]).outbox).toHaveLength(1);
});

test("handlers do not inherit the async context of whoever built the bus or published", async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  const ambient = new AsyncLocalStorage<string>();
  const seen: (string | undefined)[] = [];
  const s = ambient.run("builder", () => setup());
  s.onThing.mockImplementation(() => void seen.push(ambient.getStore()));
  await ambient.run("publisher", () => s.bus.publishMany([ThingHappened.of({ id: "t1", at: new Date() })]));
  expect(seen).toEqual([undefined]);
  await s.close();
});
