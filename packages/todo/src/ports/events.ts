import { subscribeDomain, subscribeIntegration, type DomainEventSubscription, type IntegrationEventSubscription } from "@app/common/events";

import {
  createNotifyTodoCompletedHandler,
  createTodoArchivedLogHandler,
  createTodoCompletedLogHandler,
  createTodoCreatedLogHandler,
} from "../app/event-handlers";
import type { TodoStore } from "../app/ports";
import { TodoArchivedEvent } from "../domain/todo/events/todo-archived.event";
import { TodoCompletedEvent } from "../domain/todo/events/todo-completed.event";
import { TodoCreatedEvent } from "../domain/todo/events/todo-created.event";
import { TodoCompletedIntegrationEvent } from "./integration-events";

export type TodoIntegrationSubscriptionDeps = {
  readonly todoStore: Pick<TodoStore, "markCompletionNotified">;
  readonly now?: () => Date;
};

/** In-process reactions to internal todo domain events (post-commit, best-effort). */
export function createTodoDomainSubscriptions(): readonly DomainEventSubscription[] {
  return [
    subscribeDomain(TodoCreatedEvent, "todo.created.log", createTodoCreatedLogHandler()),
    subscribeDomain(TodoCompletedEvent, "todo.completed.log", createTodoCompletedLogHandler()),
    subscribeDomain(TodoArchivedEvent, "todo.archived.log", createTodoArchivedLogHandler()),
  ];
}

/** Durable outbox consumers of versioned todo integration events (at-least-once via BullMQ). */
export function createTodoIntegrationSubscriptions(deps: TodoIntegrationSubscriptionDeps): readonly IntegrationEventSubscription[] {
  return [
    subscribeIntegration(
      TodoCompletedIntegrationEvent,
      "todo.notify-completed",
      createNotifyTodoCompletedHandler(deps.todoStore, deps.now),
    ),
  ];
}
