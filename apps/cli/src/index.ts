#!/usr/bin/env node
import { createCli } from "./create-cli";
import { createCliServices } from "./services";

const services = createCliServices();
try {
  const exitCode = await createCli().run(process.argv.slice(2), { services });
  process.exitCode = exitCode;
} finally {
  await services.close();
}
