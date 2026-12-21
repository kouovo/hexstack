import { singleton } from "@app/common/di";
import type { EventHandler } from "@app/common/events";
import { createLogger } from "@app/common/logger";

import { type TodoRepository, injectTodoRepo } from "../../adapters/todo.repository";
import type { TodoCompletedEvent } from "../../domain/todo/events/todo-completed.event";
import { TodoId } from "../../domain/todo/todo-id.value-object";

/** At-least-once: real side effects (email, webhook…) go after a successful claim, with the same idempotency key. */
@singleton()
export class NotifyTodoCompletedEventHandler implements EventHandler<TodoCompletedEvent> {
  private readonly logger = createLogger(NotifyTodoCompletedEventHandler.name);

  constructor(@injectTodoRepo() private readonly todoRepo: TodoRepository) {}

  async handle({ todoId }: TodoCompletedEvent): Promise<void> {
    const claimed = await this.todoRepo.markCompletionNotified(
      TodoId.create(todoId).unwrap("Todo event payload must carry a valid todo id"),
      new Date(),
    );
    if (!claimed) {
      this.logger.debug({ todoId }, "todo completion already notified; skipping duplicate delivery");
      return;
    }
    this.logger.info({ todoId }, "todo completion notified");
  }
}
