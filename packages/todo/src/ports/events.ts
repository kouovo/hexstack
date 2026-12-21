import { subscribe, type EventSubscriptions } from "@app/common/events";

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

export type TodoSubscriptionDeps = {
  readonly todoStore: Pick<TodoStore, "markCompletionNotified">;
  readonly now?: () => Date;
};

/** Inbound event port of the todo context: which handler reacts to which event, and how it is delivered. */
export function createTodoSubscriptions(deps: TodoSubscriptionDeps): EventSubscriptions {
  return {
    inProcess: [
      subscribe(TodoCreatedEvent, "todo.created.log", createTodoCreatedLogHandler()),
      subscribe(TodoCompletedEvent, "todo.completed.log", createTodoCompletedLogHandler()),
      subscribe(TodoArchivedEvent, "todo.archived.log", createTodoArchivedLogHandler()),
    ],
    outbox: [subscribe(TodoCompletedEvent, "todo.notify-completed", createNotifyTodoCompletedHandler(deps.todoStore, deps.now))],
  };
}

/** Outbox event names owned by the todo context (needed before wiring handlers to configure the tx runner). */
export const TODO_OUTBOX_EVENTS = [TodoCompletedEvent.name] as const;
