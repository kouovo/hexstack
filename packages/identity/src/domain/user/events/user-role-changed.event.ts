import { defineDomainEvent, type EventPayload } from "@app/common/ddd";
import { z } from "@app/common/zod";

/** Internal domain fact emitted when a user's role changes. */
export const UserRoleChangedEvent = defineDomainEvent(
  "user.role-changed",
  z.object({
    userId: z.string(),
    previousRole: z.string(),
    role: z.string(),
  }),
);
export type UserRoleChangedEvent = EventPayload<typeof UserRoleChangedEvent>;
