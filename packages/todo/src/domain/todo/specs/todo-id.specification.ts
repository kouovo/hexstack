import type { TodoId } from "../todo-id.value-object";
import type { TodoEntity } from "../todo.entity";
import type { TodoSpecVisitor } from "../todo.type";
import { TodoSpecification } from "./todo.specification";

export class TodoIdSpecification extends TodoSpecification {
  constructor(public readonly id: TodoId) {
    super();
  }

  isSatisfiedBy(todo: TodoEntity): boolean {
    return todo.id.equals(this.id);
  }

  accept(visitor: TodoSpecVisitor): void {
    visitor.id(this);
  }
}
