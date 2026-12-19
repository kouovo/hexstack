import { Specification } from "@app/common/ddd";

import type { TodoEntity } from "../todo.entity";
import type { TodoSpecVisitor } from "../todo.type";

export abstract class TodoSpecification extends Specification<TodoEntity, TodoSpecVisitor> {}
