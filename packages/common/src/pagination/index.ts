import { z } from "../zod";

/** Keyset position: the ordering tuple `(createdAt, id)` of the last returned row. */
export interface Cursor {
  createdAt: string;
  id: string;
}

/** Bump when an endpoint's ordering changes so cursors issued for the old order are rejected. */
const CURSOR_VERSION = 1;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

const cursorPayload = z.object({
  v: z.literal(CURSOR_VERSION),
  createdAt: z.iso.datetime(),
  id: z.string().min(1),
});

/** Opaque, URL-safe encoding of the full ordering tuple; callers must treat it as black box. */
export function encodeCursor(cursor: Cursor): string {
  const payload = { v: CURSOR_VERSION, createdAt: cursor.createdAt, id: cursor.id };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

/** Returns undefined for malformed, unsupported-version, or incomplete cursors. */
export function decodeCursor(raw: string): Cursor | undefined {
  if (!BASE64URL.test(raw)) return undefined;
  try {
    const json: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    const parsed = cursorPayload.safeParse(json);
    return parsed.success ? { createdAt: parsed.data.createdAt, id: parsed.data.id } : undefined;
  } catch {
    return undefined;
  }
}

/** Wire schema for cursor inputs; keeps the raw string so the query schema can decode it. */
export const cursorInputSchema = z.string().refine((raw) => decodeCursor(raw) !== undefined, {
  message: "Invalid cursor",
});

export interface Slice<T> {
  items: T[];
  nextCursor: string | null;
}

/** Trims a `limit + 1` fetch to `limit`; only a following row produces a next cursor. */
export function pageOf<T>(rows: T[], limit: number, cursorOf: (row: T) => Cursor): Slice<T> {
  if (rows.length <= limit) return { items: rows, nextCursor: null };
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: last === undefined ? null : encodeCursor(cursorOf(last)) };
}
