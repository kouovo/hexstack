import { defineIntegrationEvent, type DomainEventItem, type EventPayload, type IntegrationEventItem } from "@app/common/ddd";
import { z } from "@app/common/zod";

import { TodoCompletedEvent } from "../domain/todo/events/todo-completed.event";

/**
 * Public versioned wire contract published through the transactional outbox when a todo is completed.
 * Never rename the wire name; add a new version (e.g. `todo.completed.v2`) for breaking schema changes.
 */
export const TodoCompletedIntegrationEvent = defineIntegrationEvent(
  "todo.completed.v1",
  z.object({
    todoId: z.string(),
    // JSON carries dates as ISO strings; coerce restores Date for consumers.
    completedAt: z.coerce.date<Date>(),
  }),
);
export type TodoCompletedIntegrationEvent = EventPayload<typeof TodoCompletedIntegrationEvent>;

/** Translates internal todo domain events into public integration events while preserving event id for idempotency. */
export function projectTodoIntegrationEvents(domainEvents: readonly DomainEventItem[], correlationId?: string): IntegrationEventItem[] {
  const projected: IntegrationEventItem[] = [];
  for (const event of domainEvents) {
    if (event.name === TodoCompletedEvent.name) {
      const payload = event.payload as TodoCompletedEvent;
      projected.push(
        TodoCompletedIntegrationEvent.create({ todoId: payload.todoId, completedAt: payload.completedAt }, { id: event.id, correlationId }),
      );
    }
  }
  return projected;
}
