import { createRequire } from "node:module";

import type { Logger as PinoLogger, LoggerOptions } from "pino";
import pino from "pino";

const isDev = process.env.NODE_ENV !== "production";
const require = createRequire(import.meta.url);

const level = process.env.LOG_LEVEL ?? "info";

const prettyTransport = {
  target: require.resolve("pino-pretty"),
  options: {
    colorize: true,
    translateTime: "SYS:standard",
    ignore: "pid,hostname",
  },
};

export const loggerOptions: LoggerOptions = {
  level,
  transport: isDev ? prettyTransport : undefined,
};

export const logger = pino(loggerOptions);

/** Pino logger type used across the app; child loggers add a `module` field. */
export type Logger = PinoLogger;

/** Child logger tagged with `module`; one per module so log lines identify their source. */
export const createLogger = (module: string): Logger => logger.child({ module });
