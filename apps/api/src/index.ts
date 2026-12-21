import { parseAppConfig } from "@app/common/env";
import { serve } from "@hono/node-server";

import pkg from "../package.json";
import { appLogger } from "./middlewares/logger";
import { createApiRuntime } from "./runtime";

const config = parseAppConfig(process.env);
const runtime = createApiRuntime(config);

const server = serve({ fetch: runtime.app.fetch, port: config.http.port }, (info) => {
  appLogger.info({ version: pkg.version }, `App is running at ${info.address}:${info.port}`);
});

// Migrations intentionally do NOT run here: with multiple replicas every boot would race.
// Run `pnpm db:migrate` (CLI) as a one-shot step before rolling out new API code.
await runtime.startBackground();

let shuttingDown = false;
const shutdown = (signal: NodeJS.Signals) => {
  if (shuttingDown) return;
  shuttingDown = true;
  appLogger.info({ signal }, "shutting down");
  server.close();
  // In-flight deliveries finish (or go back to their queue) before the process exits.
  void runtime
    .close()
    .catch((error: unknown) => appLogger.error({ err: error }, "runtime close failed"))
    .finally(() => process.exit(0));
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
