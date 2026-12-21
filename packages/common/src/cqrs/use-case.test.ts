import { Result } from "better-result";
import { describe, expect, test, vi } from "vitest";

import { composeAuthorizationPolicy } from "../auth";
import { createCallContext } from "../context";
import { ForbiddenError, InvalidInputError, UnauthorizedError } from "../errors/common.errors";
import { z } from "../zod";
import { createCommand, createQuery } from "./use-case";

const policy = composeAuthorizationPolicy([
  {
    roles: ["viewer", "member"],
    statements: { todo: ["read", "create"] },
    grants: {
      viewer: { todo: ["read"] },
      member: { todo: ["read", "create"] },
    },
  },
]);

describe("createCommand / createQuery", () => {
  test("public use cases run anonymously and parse input", async () => {
    const handler = vi.fn(async (_ctx, input: { title: string }) => Result.ok(input.title.toUpperCase()));
    const cmd = createCommand({
      name: "todo.echo",
      auth: { public: true },
      policy,
      schema: z.object({ title: z.string().trim().min(1) }),
      handler,
    });

    expect(cmd.meta).toEqual({ name: "todo.echo", kind: "command", auth: { public: true } });
    const ok = await cmd(createCallContext({ requestId: "r1" }), { title: "  hello  " });
    expect(ok).toEqual(Result.ok("HELLO"));

    const invalid = await cmd(createCallContext({ requestId: "r2" }), { title: "" });
    expect(Result.isError(invalid) && invalid.error).toBeInstanceOf(InvalidInputError);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("protected use cases reject anonymous callers with UnauthorizedError before parsing or running", async () => {
    const handler = vi.fn(async () => Result.ok("ok"));
    const query = createQuery({
      name: "todo.list",
      auth: { permissions: { todo: ["read"] } },
      policy,
      schema: z.object({ limit: z.number().int().positive() }),
      handler,
    });

    const result = await query(createCallContext({ requestId: "r1" }), { limit: -1 });
    expect(Result.isError(result) && result.error).toBeInstanceOf(UnauthorizedError);
    expect(handler).not.toHaveBeenCalled();
  });

  test("protected use cases reject roles without the required permission with ForbiddenError", async () => {
    const handler = vi.fn(async () => Result.ok("ok"));
    const cmd = createCommand({
      name: "todo.create",
      auth: { permissions: { todo: ["create"] } },
      policy,
      handler,
    });

    const denied = await cmd(
      createCallContext({ requestId: "r1", principal: { userId: "u1", sessionId: "s1", role: "viewer" } }),
      undefined,
    );
    expect(Result.isError(denied) && denied.error).toBeInstanceOf(ForbiddenError);
    expect(handler).not.toHaveBeenCalled();

    const allowed = await cmd(
      createCallContext({ requestId: "r2", principal: { userId: "u2", sessionId: "s2", role: "member" } }),
      undefined,
    );
    expect(allowed).toEqual(Result.ok("ok"));
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
