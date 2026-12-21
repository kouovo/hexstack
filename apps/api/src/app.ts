import { createAppRouter } from "@app/api-contract";
import type { ReadinessChecker } from "@app/common/bootstrap";
import type { PublicError, PublicErrorCatalog } from "@app/common/errors";
import { createAuthenticateMiddleware, createSessionCookie, type IdentityApp } from "@app/identity";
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
  /** Browser origins allowed to call the API with cookies (CORS + CSRF). */
  readonly trustedOrigins?: readonly string[];
  /** Controls `__Host-` prefix and `Secure` attribute on the session cookie. Defaults to true. */
  readonly sessionCookieSecure?: boolean;
  /** Checks database and Redis connectivity for `GET /readyz`. Defaults to reporting ok (in-memory tests). */
  readonly checkReadiness?: ReadinessChecker;
};

const getCallContext = (c: { get: (key: "callContext") => AppEnv["Variables"]["callContext"] }) => c.get("callContext");

const defaultReadiness: ReadinessChecker = async () => ({
  status: "ok",
  checks: { postgres: "ok", redis: "ok" },
});

/** Pure HTTP composition: every dependency and config slice is passed explicitly, with no module globals. */
export function createApp({
  todo,
  identity,
  publicErrors,
  trustedOrigins = [],
  sessionCookieSecure = true,
  checkReadiness = defaultReadiness,
}: CreateAppOptions) {
  const app = new Hono<AppEnv>();
  const sessionCookie = createSessionCookie({ secure: sessionCookieSecure });
  const router = createAppRouter({ todo, identity, sessionCookie });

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
      sessionCookie,
      getCallContext: (c) => c.get("callContext"),
      setCallContext: (c, next) => c.set("callContext", next),
    }),
  );
  app.use("*", timing());

  app.onError((error, c) => reportHttpError(c, error, publicErrors));

  app.notFound((c) => c.json({ _tag: "NotFoundError", message: "Not found" } satisfies PublicError, 404));
  // Liveness: fast, zero external I/O.
  app.get("/health", (c) => c.json({ status: "ok" }));
  // Readiness: verifies Postgres and Redis connectivity; includes non-failing outbox backlog stats.
  app.get("/readyz", async (c) => {
    const report = await checkReadiness();
    return c.json(report, report.status === "ok" ? 200 : 503);
  });
  // REST example, served by the todo context's HTTP port.
  app.get("/todos", createListTodosHttpHandler(todo, publicErrors, getCallContext));
  app.use("/rpc/*", rpc({ prefix: "/rpc", router, publicErrors, getCallContext }));

  return app;
}
