import { describe, expect, test } from "vitest";

import { cursorInputSchema, decodeCursor, encodeCursor, pageOf } from "./index";

const cursor = { createdAt: "2024-01-01T00:00:01.000Z", id: "usr_a" };

describe("cursor codec", () => {
  test("round-trips the full ordering tuple and is URL-safe", () => {
    const raw = encodeCursor(cursor);
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(raw)).toEqual(cursor);
    expect(cursorInputSchema.safeParse(raw).success).toBe(true);
  });

  test("rejects malformed, truncated, wrong-version and incomplete cursors", () => {
    const valid = encodeCursor(cursor);
    const wrongVersion = Buffer.from(JSON.stringify({ v: 2, ...cursor })).toString("base64url");
    const missingId = Buffer.from(JSON.stringify({ v: 1, createdAt: cursor.createdAt, id: "" })).toString("base64url");
    const badDate = Buffer.from(JSON.stringify({ v: 1, createdAt: "yesterday", id: cursor.id })).toString("base64url");
    for (const raw of ["", "not base64!", valid.slice(0, 5), wrongVersion, missingId, badDate]) {
      expect(decodeCursor(raw)).toBeUndefined();
      expect(cursorInputSchema.safeParse(raw).success).toBe(false);
    }
  });
});

const keys = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id_${i}`, createdAt: `2024-01-01T00:00:0${i}.000Z` }));

describe("pageOf", () => {
  test("returns all rows and no cursor when the fetch did not overflow", () => {
    expect(pageOf(keys(2), 5, (row) => row)).toEqual({ items: keys(2), nextCursor: null });
    expect(pageOf([], 5, () => cursor)).toEqual({ items: [], nextCursor: null });
  });

  test("trims the extra row and points the next cursor at the last kept row", () => {
    const page = pageOf(keys(3), 2, (row) => row);
    expect(page.items.map((row) => row.id)).toEqual(["id_0", "id_1"]);
    expect(decodeCursor(page.nextCursor ?? "")).toEqual(keys(2)[1]);
  });
});
