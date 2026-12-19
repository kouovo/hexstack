import { createLogger, type Logger } from "@app/common/logger";

import pkg from "../../package.json";

/** Process-wide API logger tagged with the package name. */
export const appLogger: Logger = createLogger(pkg.name);
