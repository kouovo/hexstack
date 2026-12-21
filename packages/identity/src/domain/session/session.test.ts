import { describe, expect, test } from "vitest";

import { asUserId } from "../user/user-id";
import { isSessionExpired, refreshSessionIfDue, SESSION_REFRESH_INTERVAL_MS, SESSION_TTL_MS, startSession } from "./session";

describe("session domain functions", () => {
  test("startSession sets sliding TTL and isSessionExpired checks boundary", () => {
    const t0 = new Date("2024-01-01T00:00:00Z");
    const session = startSession({ id: "sess_1", userId: asUserId("usr_1"), secretHash: "abc", at: t0 });

    expect(session.expiresAt.getTime()).toBe(t0.getTime() + SESSION_TTL_MS);
    expect(isSessionExpired(session, new Date(t0.getTime() + SESSION_TTL_MS - 1))).toBe(false);
    expect(isSessionExpired(session, new Date(t0.getTime() + SESSION_TTL_MS))).toBe(true);
  });

  test("refreshSessionIfDue slides expiry only once per refresh interval without mutating input", () => {
    const t0 = new Date("2024-01-01T00:00:00Z");
    const session = startSession({ id: "sess_1", userId: asUserId("usr_1"), secretHash: "abc", at: t0 });

    const tooSoon = refreshSessionIfDue(session, new Date(t0.getTime() + SESSION_REFRESH_INTERVAL_MS - 1));
    expect(tooSoon.refreshed).toBe(false);
    expect(tooSoon.session).toBe(session);

    const t1 = new Date(t0.getTime() + SESSION_REFRESH_INTERVAL_MS);
    const due = refreshSessionIfDue(session, t1);
    expect(due.refreshed).toBe(true);
    expect(due.session.refreshedAt).toEqual(t1);
    expect(due.session.expiresAt.getTime()).toBe(t1.getTime() + SESSION_TTL_MS);
    expect(session.refreshedAt).toEqual(t0);
  });
});
