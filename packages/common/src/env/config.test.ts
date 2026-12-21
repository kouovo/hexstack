import { describe, expect, test } from "vitest";

import { parseAppConfig } from "./config";

describe("parseAppConfig", () => {
  test("parses empty env into grouped readonly defaults without reading process.env", () => {
    const config = parseAppConfig({});
    expect(config).toEqual({
      nodeEnv: "development",
      http: { port: 3001, corsOrigins: [] },
      auth: { sessionCookieSecure: true },
      db: {
        url: undefined,
        directUrl: undefined,
        prepare: true,
        statementTimeoutMs: 0,
        heavyStatementTimeoutMs: 120_000,
      },
      redis: { url: undefined },
      outbox: {
        pollIntervalMs: 1_000,
        jobAttempts: 10,
        jobBackoffMs: 1_000,
        backlogWarnCount: 1_000,
        backlogWarnAgeSeconds: 300,
      },
    });
  });

  test("parses custom values, trims CORS origins, and treats empty strings as unset", () => {
    const config = parseAppConfig({
      NODE_ENV: "production",
      PORT: "4000",
      CORS_ORIGINS: " https://app.example.com , https://admin.example.com ",
      SESSION_COOKIE_SECURE: "false",
      POSTGRES_URL: "postgres://u:p@localhost:5432/db",
      POSTGRES_DIRECT_URL: "",
      POSTGRES_PREPARE: "false",
      REDIS_URL: "redis://localhost:6379/1",
      OUTBOX_POLL_INTERVAL_MS: "250",
      DOMAIN_EVENT_JOB_ATTEMPTS: "5",
      DOMAIN_EVENT_JOB_BACKOFF_MS: "500",
      OUTBOX_BACKLOG_WARN_COUNT: "250",
      OUTBOX_BACKLOG_WARN_AGE_SECONDS: "60",
    });

    expect(config.nodeEnv).toBe("production");
    expect(config.http).toEqual({
      port: 4000,
      corsOrigins: ["https://app.example.com", "https://admin.example.com"],
    });
    expect(config.auth.sessionCookieSecure).toBe(false);
    expect(config.db).toMatchObject({
      url: "postgres://u:p@localhost:5432/db",
      directUrl: undefined,
      prepare: false,
    });
    expect(config.redis.url).toBe("redis://localhost:6379/1");
    expect(config.outbox).toEqual({
      pollIntervalMs: 250,
      jobAttempts: 5,
      jobBackoffMs: 500,
      backlogWarnCount: 250,
      backlogWarnAgeSeconds: 60,
    });
  });

  test("rejects invalid boolean or numeric flags", () => {
    expect(() => parseAppConfig({ SESSION_COOKIE_SECURE: "yes" })).toThrow();
    expect(() => parseAppConfig({ PORT: "0" })).toThrow();
    expect(() => parseAppConfig({ OUTBOX_BACKLOG_WARN_AGE_SECONDS: "-1" })).toThrow();
  });
});
