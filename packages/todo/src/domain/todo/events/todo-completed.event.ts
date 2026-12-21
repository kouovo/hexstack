import { defineDomainEvent, type EventPayload } from "@app/common/ddd";
import { z } from "@app/common/zod";

/** Internal domain fact emitted when an open todo is completed. */
export const TodoCompletedEvent = defineDomainEvent(
  "todo.completed",
  z.object({
    todoId: z.string(),
    completedAt: z.date(),
  }),
);
export type TodoCompletedEvent = EventPayload<typeof TodoCompletedEvent>;
