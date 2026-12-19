import { env } from "@app/common/env";
import { type PublicError } from "@app/common/errors";
import { authenticate } from "@app/identity";
import { listTodos } from "@app/todo";
import { httpInstrumentationMiddleware } from "@hono/otel";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { timing } from "hono/timing";

import { reportHttpError } from "./http-errors";
import { csrf } from "./middlewares/csrf";
import { requestContext } from "./middlewares/request-context";
import { rpc } from "./middlewares/rpc";
import { SERVICE_NAME, SERVICE_VERSION } from "./service-info";

type CreateAppOptions = {
  /** Browser origins allowed to call the API with cookies (CORS + CSRF). Defaults to CORS_ORIGINS. */
  trustedOrigins?: readonly string[];
};

/** HTTP composition only. DI must be registered by the caller (see index.ts), which keeps this testable. */
export function createApp({ trustedOrigins = env.CORS_ORIGINS }: CreateAppOptions = {}) {
  const app = new Hono();

  // First, so the server span covers CORS/auth too. A no-op unless the SDK was started (see telemetry.ts).
  app.use(
    "*",
    httpInstrumentationMiddleware({
      serviceName: SERVICE_NAME,
      serviceVersion: SERVICE_VERSION,
      // Query strings may carry tokens: keep them out of the tracing backend.
      getUrlFull: (c) => {
        const url = new URL(c.req.url);
        return `${url.origin}${url.pathname}`;
      },
    }),
  );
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
  app.use("*", csrf({ trustedOrigins }));
  app.use("*", authenticate());
  app.use("*", timing());

  app.onError((error, c) => reportHttpError(c, error));

  app.notFound((c) => c.json({ _tag: "NotFoundError", message: "Not found" } satisfies PublicError, 404));
  app.get("/health", (c) => c.json({ status: "ok" }));
  // REST example, served by the todo context's HTTP port.
  app.get("/todos", (c) => listTodos(c));
  app.use("/rpc/*", rpc({ prefix: "/rpc" }));

  return app;
}
