import type { TodoStatus } from "../todo-status.value-object";
import type { TodoEntity } from "../todo.entity";
import type { TodoSpecVisitor } from "../todo.type";
import { TodoSpecification } from "./todo.specification";

export class TodoStatusSpecification extends TodoSpecification {
  constructor(public readonly status: TodoStatus) {
    super();
  }

  isSatisfiedBy(todo: TodoEntity): boolean {
    return todo.status.equals(this.status);
  }

  accept(visitor: TodoSpecVisitor): void {
    visitor.status(this);
  }
}
