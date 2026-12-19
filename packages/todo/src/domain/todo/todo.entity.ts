import { AggregateRoot, type EntityState } from "@app/common/ddd";
import { Result } from "better-result";

import { TodoArchivedEvent } from "./events/todo-archived.event";
import { TodoCompletedEvent } from "./events/todo-completed.event";
import { TodoCreatedEvent } from "./events/todo-created.event";
import { TodoId } from "./todo-id.value-object";
import { TodoStatus, type TodoStatusValue } from "./todo-status.value-object";
import type { TodoTitle } from "./todo-title.value-object";
import { TodoTransitionNotAllowedError } from "./todo.errors";

export interface TodoState extends EntityState<TodoId> {
  title: TodoTitle;
  status: TodoStatus;
  completedAt: Date | null;
  /** Set once by the completion job (TodoRepository.markCompletionNotified). */
  completionNotifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class TodoEntity extends AggregateRoot<TodoState> {
  get title(): TodoTitle {
    return this.state.title;
  }

  get status(): TodoStatus {
    return this.state.status;
  }

  get completedAt(): Date | null {
    return this.state.completedAt;
  }

  get completionNotifiedAt(): Date | null {
    return this.state.completionNotifiedAt;
  }

  get createdAt(): Date {
    return this.state.createdAt;
  }

  get updatedAt(): Date {
    return this.state.updatedAt;
  }

  /** Creates a new open todo; `at` is the timestamp used for both createdAt and updatedAt. */
  static create(title: TodoTitle, at = new Date()): TodoEntity {
    const todo = new TodoEntity({
      id: TodoId.generate(),
      title,
      status: TodoStatus.open(),
      completedAt: null,
      completionNotifiedAt: null,
      createdAt: at,
      updatedAt: at,
    });
    todo.addDomainEvent(TodoCreatedEvent, { todoId: todo.id.value, title: todo.title.value });
    return todo;
  }

  static rehydrate(state: TodoState): TodoEntity {
    return new TodoEntity({ ...state });
  }

  complete(at = new Date()): Result<void, TodoTransitionNotAllowedError> {
    const transitioned = this.transitionTo("completed", at);
    if (Result.isError(transitioned)) return transitioned;
    this.state.completedAt = at;
    this.addDomainEvent(TodoCompletedEvent, { todoId: this.id.value, completedAt: at });
    return Result.ok();
  }

  archive(at = new Date()): Result<void, TodoTransitionNotAllowedError> {
    const previousStatus = this.state.status.value;
    const transitioned = this.transitionTo("archived", at);
    if (Result.isError(transitioned)) return transitioned;
    this.addDomainEvent(TodoArchivedEvent, { todoId: this.id.value, previousStatus, archivedAt: at });
    return Result.ok();
  }

  private transitionTo(next: TodoStatusValue, at: Date): Result<void, TodoTransitionNotAllowedError> {
    const from = this.state.status.value;
    if (!this.state.status.canTransitionTo(next)) {
      return Result.err(new TodoTransitionNotAllowedError({ todoId: this.id.value, from, to: next }));
    }
    this.state.status = TodoStatus.rehydrate(next);
    this.state.updatedAt = at;
    return Result.ok();
  }
}
