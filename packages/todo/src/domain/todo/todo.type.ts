import type { SpecVisitor } from "@app/common/ddd";

import type { TodoIdSpecification } from "./specs/todo-id.specification";
import type { TodoStatusSpecification } from "./specs/todo-status.specification";
import type { TodoTitleSpecification } from "./specs/todo-title.specification";

/** One method per concrete spec. Persistence implements it as a SQL query visitor. */
export interface TodoSpecVisitor extends SpecVisitor {
  id(spec: TodoIdSpecification): void;
  title(spec: TodoTitleSpecification): void;
  status(spec: TodoStatusSpecification): void;
}
