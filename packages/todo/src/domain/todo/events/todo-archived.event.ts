import { defineDomainEvent, type EventPayload } from "@app/common/ddd";
import { z } from "@app/common/zod";

/** Internal domain fact emitted when a todo is archived. */
export const TodoArchivedEvent = defineDomainEvent(
  "todo.archived",
  z.object({
    todoId: z.string(),
    previousStatus: z.string(),
    archivedAt: z.date(),
  }),
);
export type TodoArchivedEvent = EventPayload<typeof TodoArchivedEvent>;
