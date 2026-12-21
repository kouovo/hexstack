import type { CallContext } from "@app/common/context";
import type { PublicErrorCatalog } from "@app/common/errors";
import { Result } from "better-result";
import type { Context } from "hono";

import type { TodoApp } from "../app/create-todo-app";
import { listTodosInput } from "../app/use-cases";

const listTodosParams = listTodosInput.partial().optional();

/** REST example: `GET /todos`; the query enforces its own permissions and returns a typed Result. */
export function createListTodosHttpHandler(
  app: Pick<TodoApp, "list">,
  publicErrors: PublicErrorCatalog,
  getCallContext: (c: Context) => CallContext,
) {
  return async (c: Context): Promise<Response> => {
    const limit = c.req.query("limit");
    const cursor = c.req.query("cursor");
    const parsed = listTodosParams.safeParse({
      status: c.req.query("status"),
      limit: limit === undefined ? undefined : Number(limit),
      cursor,
    });
    if (!parsed.success) {
      return c.json({ _tag: "InvalidInput", message: parsed.error.issues[0]?.message ?? "Invalid input" }, 400);
    }

    const result = await app.list(getCallContext(c), parsed.data ?? {});
    if (Result.isError(result)) {
      const projected = publicErrors.projectHttp(result.error);
      if (!projected) throw result.error;
      return c.json(projected.body, projected.status);
    }
    return c.json({ todos: result.value.todos, nextCursor: result.value.nextCursor });
  };
}
