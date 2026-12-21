import { createAppRouter } from "@app/api-contract";
import { env } from "@app/common/env";
import type { PublicError, PublicErrorCatalog } from "@app/common/errors";
import { createAuthenticateMiddleware, type IdentityApp } from "@app/identity";
import { createListTodosHttpHandler, type TodoApp } from "@app/todo";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { timing } from "hono/timing";

import { reportHttpError } from "./http-errors";
import { csrf } from "./middlewares/csrf";
import { requestContext, type AppEnv } from "./middlewares/request-context";
import { rpc } from "./middlewares/rpc";

export type CreateAppOptions = {
  readonly todo: TodoApp;
  readonly identity: IdentityApp;
  readonly publicErrors: PublicErrorCatalog;
  /** Browser origins allowed to call the API with cookies (CORS + CSRF). Defaults to CORS_ORIGINS. */
  readonly trustedOrigins?: readonly string[];
};

const getCallContext = (c: { get: (key: "callContext") => AppEnv["Variables"]["callContext"] }) => c.get("callContext");

/** Pure HTTP composition: every dependency is passed explicitly, so tests create isolated apps without globals. */
export function createApp({ todo, identity, publicErrors, trustedOrigins = env.CORS_ORIGINS }: CreateAppOptions) {
  const app = new Hono<AppEnv>();
  const router = createAppRouter({ todo, identity });

  app.use(
    "*",
    cors({
      origin: (origin) => (trustedOrigins.includes(origin) ? origin : null),
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization"],
      credentials: true,
    }),
  );
  app.use("*", requestContext());
  app.use("*", csrf({ trustedOrigins, publicErrors }));
  app.use(
    "*",
    createAuthenticateMiddleware(identity.sessions, {
      getCallContext: (c) => c.get("callContext"),
      setCallContext: (c, next) => c.set("callContext", next),
    }),
  );
  app.use("*", timing());

  app.onError((error, c) => reportHttpError(c, error, publicErrors));

  app.notFound((c) => c.json({ _tag: "NotFoundError", message: "Not found" } satisfies PublicError, 404));
  app.get("/health", (c) => c.json({ status: "ok" }));
  // REST example, served by the todo context's HTTP port.
  app.get("/todos", createListTodosHttpHandler(todo, publicErrors, getCallContext));
  app.use("/rpc/*", rpc({ prefix: "/rpc", router, publicErrors, getCallContext }));

  return app;
}
