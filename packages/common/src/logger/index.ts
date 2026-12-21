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

/** `{ debug, info, error }(msg, fields)` loggers, e.g. millstream's `Logger`. */
export interface FieldsLogger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

/** An `error` field becomes pino's serialized `err`. */
const toPinoFields = (extra?: Record<string, unknown>) => {
  if (!extra || !("error" in extra)) return extra ?? {};
  const { error, ...rest } = extra;
  return { ...rest, err: error };
};

/** Adapts the pino logger to millstream's `{ debug, info, error }(msg, fields)` shape. */
export const toFieldsLogger = (target: Logger): FieldsLogger => {
  return {
    debug: (msg, extra) => target.debug(toPinoFields(extra), msg),
    info: (msg, extra) => target.info(toPinoFields(extra), msg),
    error: (msg, extra) => target.error(toPinoFields(extra), msg),
  };
};
