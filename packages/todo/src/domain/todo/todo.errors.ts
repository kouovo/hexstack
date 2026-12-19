import { TaggedError } from "better-result";

import type { TodoStatusValue } from "./todo-status.value-object";

export class TodoIdRequiredError extends TaggedError("TodoIdRequiredError")<{ message: string }> {
  readonly kind = "validation";
  readonly retryable = false;
  readonly field = "todoId";
  constructor() {
    super({ message: "Todo ID is required" });
  }
}

export class TodoTitleInvalidError extends TaggedError("TodoTitleInvalidError")<{ length: number; message: string }> {
  readonly kind = "validation";
  readonly retryable = false;
  readonly minLength = 1;
  readonly maxLength = 200;
  constructor(length: number) {
    super({ length, message: "Todo title must be 1-200 characters" });
  }
}

export class TodoStatusInvalidError extends TaggedError("TodoStatusInvalidError")<{ status: string; message: string }> {
  readonly kind = "validation";
  readonly retryable = false;
  constructor(status: string) {
    super({ status, message: `Unknown todo status "${status}"` });
  }
}

export type TodoValidationError = TodoIdRequiredError | TodoTitleInvalidError | TodoStatusInvalidError;

export class TodoNotFoundError extends TaggedError("TodoNotFoundError")<{ todoId: string; message: string }> {
  readonly kind = "not-found";
  readonly retryable = false;
  constructor(args: { todoId: string }) {
    super({
      todoId: args.todoId,
      message: `Todo ${args.todoId} was not found; it may have been deleted or the id is wrong. Nothing was changed.`,
    });
  }
}

export class TodoModifiedConcurrentlyError extends TaggedError("TodoModifiedConcurrentlyError")<{
  todoId: string;
  expectedStatus: TodoStatusValue;
  message: string;
}> {
  readonly kind = "conflict";
  readonly retryable = false;
  constructor(args: { todoId: string; expectedStatus: TodoStatusValue }) {
    super({
      ...args,
      message: `Todo ${args.todoId} was no longer "${args.expectedStatus}" when saving; a concurrent request changed it first. This transaction was rolled back; reload and retry.`,
    });
  }
}

export type ChangeTodoStatusError = TodoNotFoundError | TodoTransitionNotAllowedError | TodoModifiedConcurrentlyError;
export type TodoError = ChangeTodoStatusError | TodoValidationError;

export class TodoTransitionNotAllowedError extends TaggedError("TodoTransitionNotAllowedError")<{
  todoId: string;
  from: TodoStatusValue;
  to: TodoStatusValue;
  message: string;
}> {
  readonly kind = "conflict";
  readonly retryable = false;

  constructor(args: { todoId: string; from: TodoStatusValue; to: TodoStatusValue }) {
    super({
      ...args,
      message: `Cannot change todo ${args.todoId} from "${args.from}" to "${args.to}"; reload the todo before retrying.`,
    });
  }
}
