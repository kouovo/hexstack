import { createHash } from "node:crypto";

import { stableStringify } from "@app/common/cache";

import type { TodoStatusValue } from "../domain/todo/todo-status.value-object";

/** Every input that changes the result must be part of the key. Hashed so keys stay short and opaque. */
export function todoListQueryKey(input: { status?: TodoStatusValue | undefined; limit: number }): string {
  return createHash("sha1")
    .update(stableStringify({ status: input.status ?? null, limit: input.limit }))
    .digest("hex")
    .slice(0, 16);
}
