import { defineDomainEvent, type EventPayload } from "@app/common/ddd";
import { z } from "@app/common/zod";

/** Internal domain fact emitted when a new user registers. */
export const UserSignedUpEvent = defineDomainEvent(
  "user.signed-up",
  z.object({
    userId: z.string(),
    email: z.string(),
  }),
);
export type UserSignedUpEvent = EventPayload<typeof UserSignedUpEvent>;
