import { MEDIATOR, type Mediator } from "@app/common/cqrs";
import { container } from "@app/common/di";
import { projectPublicError } from "@app/common/errors";
import { Result } from "better-result";
import type { Context } from "hono";

import { ListTodosQuery, listTodosInput } from "../app/query/list-todos.query";

const listTodosParams = listTodosInput.partial().optional();

/** REST example: `GET /todos`; the query declares its own permission and the mediator enforces it. */
export async function listTodos(c: Context): Promise<Response> {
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

  const result = await container.resolve<Mediator>(MEDIATOR).query(ListTodosQuery, parsed.data ?? {});
  if (Result.isError(result)) return errorResponse(c, result.error);
  return c.json({ todos: result.value.todos, nextCursor: result.value.nextCursor });
}

/** Expected failures project through the shared public error catalog; unprojected failures reach Hono's onError. */
function errorResponse(c: Context, error: Error): Response {
  const projected = projectPublicError(error);
  if (!projected) throw error;
  return c.json(projected.body, projected.status);
}
