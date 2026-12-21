#!/usr/bin/env node
import { parseAppConfig } from "@app/common/env";

import { createCli } from "./create-cli";
import { createCliServices } from "./services";

const config = parseAppConfig(process.env);
const services = createCliServices(config);
try {
  const exitCode = await createCli().run(process.argv.slice(2), { services });
  process.exitCode = exitCode;
} finally {
  await services.close();
}
