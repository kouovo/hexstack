import type { EventHandler } from "@app/common/events";
import { createLogger } from "@app/common/logger";

import type { TodoArchivedEvent } from "../domain/todo/events/todo-archived.event";
import type { TodoCompletedEvent } from "../domain/todo/events/todo-completed.event";
import type { TodoCreatedEvent } from "../domain/todo/events/todo-created.event";
import { parseTodoId } from "../domain/todo/todo-id";
import type { TodoCompletedIntegrationEvent } from "../ports/integration-events";
import type { TodoStore } from "./ports";

export function createTodoCreatedLogHandler(): EventHandler<TodoCreatedEvent> {
  const logger = createLogger("todo-created");
  return ({ todoId, title }) => {
    logger.info({ todoId, title }, "todo created");
  };
}

export function createTodoCompletedLogHandler(): EventHandler<TodoCompletedEvent> {
  const logger = createLogger("todo-completed");
  return ({ todoId, completedAt }) => {
    logger.info({ todoId, completedAt }, "todo completed");
  };
}

export function createTodoArchivedLogHandler(): EventHandler<TodoArchivedEvent> {
  const logger = createLogger("todo-archived");
  return ({ todoId, previousStatus, archivedAt }) => {
    logger.info({ todoId, previousStatus, archivedAt }, "todo archived");
  };
}

/** At-least-once integration consumer: external side effects go after a successful claim, keyed by meta.id. */
export function createNotifyTodoCompletedHandler(
  todoStore: Pick<TodoStore, "markCompletionNotified">,
  now: () => Date = () => new Date(),
): EventHandler<TodoCompletedIntegrationEvent> {
  const logger = createLogger("notify-todo-completed");
  return async ({ todoId }) => {
    const claimed = await todoStore.markCompletionNotified(
      parseTodoId(todoId).unwrap("Todo integration event payload must carry a valid todo id"),
      now(),
    );
    if (!claimed) {
      logger.debug({ todoId }, "todo completion already notified; skipping duplicate delivery");
      return;
    }
    logger.info({ todoId }, "todo completion notified");
  };
}
