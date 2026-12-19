import type { TodoTitle } from "../todo-title.value-object";
import type { TodoEntity } from "../todo.entity";
import type { TodoSpecVisitor } from "../todo.type";
import { TodoSpecification } from "./todo.specification";

export class TodoTitleSpecification extends TodoSpecification {
  constructor(public readonly title: TodoTitle) {
    super();
  }

  isSatisfiedBy(todo: TodoEntity): boolean {
    return todo.title.equals(this.title);
  }

  accept(visitor: TodoSpecVisitor): void {
    visitor.title(this);
  }
}
