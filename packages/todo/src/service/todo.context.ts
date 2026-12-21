import type { BoundedContext } from "@app/common/service";

import { KyselyTodoReader } from "../adapters/todo.reader";
import { TODO_READER } from "../adapters/todo.reader";
import { KyselyTodoRepository } from "../adapters/todo.repository";
import { TODO_REPO } from "../adapters/todo.repository";
import { TODO_HANDLERS } from "../app/app";
import { todoPermissionDeclaration } from "../domain/todo/permissions";
import { TODO_SUBSCRIPTIONS } from "../ports/events";
import { TODO_PUBLIC_ERRORS } from "../ports/public-errors";

export const todoContext: BoundedContext = {
  name: "todo",
  registerAdapters(container) {
    container.registerSingleton(TODO_REPO, KyselyTodoRepository);
    container.registerSingleton(TODO_READER, KyselyTodoReader);
  },
  permissions: todoPermissionDeclaration,
  handlers: TODO_HANDLERS,
  subscriptions: TODO_SUBSCRIPTIONS,
  publicErrors: TODO_PUBLIC_ERRORS,
};
