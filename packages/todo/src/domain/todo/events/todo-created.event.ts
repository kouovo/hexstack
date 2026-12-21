import { defineDomainEvent, type EventPayload } from "@app/common/ddd";
import { z } from "@app/common/zod";

/** Internal domain fact emitted when a todo is created. */
export const TodoCreatedEvent = defineDomainEvent(
  "todo.created",
  z.object({
    todoId: z.string(),
    title: z.string(),
  }),
);
export type TodoCreatedEvent = EventPayload<typeof TodoCreatedEvent>;
