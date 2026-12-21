import { describe, expect, test, vi } from "vitest";

import { defineDomainEvent } from "../ddd/events";
import { z } from "../zod";
import { createInProcessDispatcher } from "./in-process";
import { subscribeDomain } from "./subscription";

const ThingHappened = defineDomainEvent("test.thing-happened", z.object({ id: z.string(), at: z.date() }));
const OtherThing = defineDomainEvent("test.other-thing", z.object({ id: z.string() }));

describe("createInProcessDispatcher", () => {
  test("delivers events directly to subscribed handlers without JSON round-trip", async () => {
    const onThing = vi.fn();
    const onThingToo = vi.fn();
    const onOther = vi.fn();
    const dispatch = createInProcessDispatcher([
      subscribeDomain(ThingHappened, "thing", onThing),
      subscribeDomain(ThingHappened, "thing-too", onThingToo),
      subscribeDomain(OtherThing, "other", onOther),
    ]);

    const at = new Date("2024-01-01T00:00:00.000Z");
    await dispatch([ThingHappened.create({ id: "t1", at }, "event_1")]);

    expect(onThing).toHaveBeenCalledExactlyOnceWith({ id: "t1", at }, { id: "event_1" });
    expect(onThing.mock.calls[0]![0].at).toBe(at);
    expect(onThingToo).toHaveBeenCalledOnce();
    expect(onOther).not.toHaveBeenCalled();
  });

  test("isolates failing handlers so other handlers run and dispatch resolves", async () => {
    const failing = vi.fn(() => {
      throw new Error("boom");
    });
    const healthy = vi.fn();
    const dispatch = createInProcessDispatcher([
      subscribeDomain(ThingHappened, "failing", failing),
      subscribeDomain(ThingHappened, "healthy", healthy),
    ]);

    await expect(dispatch([ThingHappened.create({ id: "t1", at: new Date() })])).resolves.toBeUndefined();
    expect(failing).toHaveBeenCalledOnce();
    expect(healthy).toHaveBeenCalledOnce();
  });

  test("enforces bounded concurrency across handler invocations", async () => {
    let active = 0;
    let peak = 0;
    const handler = vi.fn(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
    });
    const dispatch = createInProcessDispatcher([subscribeDomain(OtherThing, "other", handler)], { concurrency: 2 });

    await dispatch(Array.from({ length: 6 }, (_, i) => OtherThing.create({ id: `o${i}` })));
    expect(handler).toHaveBeenCalledTimes(6);
    expect(peak).toBeLessThanOrEqual(2);
  });

  test("rejects duplicate subscription names at startup", () => {
    expect(() =>
      createInProcessDispatcher([subscribeDomain(ThingHappened, "dup", () => {}), subscribeDomain(OtherThing, "dup", () => {})]),
    ).toThrow(/dup/);
  });
});
