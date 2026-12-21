import { Redis, type RedisOptions } from "ioredis";

import { createLogger } from "../logger";

export function createRedisClient(options: RedisOptions | string): Redis {
  const client = typeof options === "string" ? new Redis(options) : new Redis(options);
  return wire(client);
}

const logger = createLogger("RedisClient");

function wire(client: Redis): Redis {
  client.on("error", (err) => {
    logger.error({ err }, "redis client error");
  });
  client.on("ready", () => {
    logger.debug({ host: client.options.host, port: client.options.port }, "redis client ready");
  });
  return client;
}
