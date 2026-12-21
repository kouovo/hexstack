# Infrastructure

Shared infrastructure lives in [`@app/common`](../packages/common). There is no container or registration step:
apps build the pieces explicitly in their composition roots from the config slices they parsed once at startup.

| Factory                                                  | Scope                                                             | Returns                                              |
| -------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------- |
| [`createInfrastructure`](../packages/common/src/bootstrap/compose.ts) | Postgres (Kysely + Postgres.js), Redis client and BullMQ queue   | `{ db, redis, queue, close() }`                      |
| [`createPostgresDatabase`](../packages/common/src/bootstrap/compose.ts) | Postgres only, for processes with no Redis or workers (the CLI) | `{ db, close() }`                                    |
| [`createSharedPolicies`](../packages/common/src/bootstrap/compose.ts) | Composes context permission declarations and public error maps    | `{ authPolicy, publicErrors }`                       |
| [`createEventRuntime`](../packages/common/src/events/runtime.ts)      | Domain/Integration subscriptions; optional relay and BullMQ workers | `{ appendOutbox, dispatchInProcess, relayOnce, start, close }` |
| [`createReadinessChecker`](../packages/common/src/bootstrap/readiness.ts) | Postgres `SELECT 1` + Redis `PING` within a 2 s timeout, plus outbox backlog stats | `() => Promise<ReadinessReport>` |

`createInfrastructure().close()` tears resources down in reverse order: queue, Redis, Postgres.

- [Queues and scheduled jobs](#queues-and-scheduled-jobs)
- [Logging](#logging)

## Queues and scheduled jobs

[`createBullMQJobDispatcher`](../packages/common/src/queue/bullmq/bullmq-job-dispatcher.adapter.ts) implements
`JobDispatcher`: `enqueue`, `registerJob`, `scheduleRepeat`, `unscheduleRepeat`. With `workersEnabled: false` the CLI
can enqueue jobs but starts no worker. Completed jobs are kept up to 1,000, failed jobs up to 5,000.

At API startup ([runtime.ts](../apps/api/src/runtime.ts), [maintenance.ts](../apps/api/src/maintenance.ts)):

| Job                                  | Schedule             | Owner                                                    |
| ------------------------------------ | -------------------- | -------------------------------------------------------- |
| Outbox relay                         | continuous per replica | `createEventRuntime` (`FOR UPDATE SKIP LOCKED` claims)   |
| One worker per integration subscription | on demand         | `createEventRuntime` (`registerIntegrationWorkers`)     |
| `session-cleanup-tick`               | hourly, cluster-wide | identity ([jobs.ts](../packages/identity/src/ports/jobs.ts)) |
| `outbox-backlog-check`               | every 5 minutes      | `maintenance.ts`; warns above `OUTBOX_BACKLOG_WARN_COUNT` / `OUTBOX_BACKLOG_WARN_AGE_SECONDS` |
| Retired `outbox-relay-tick`, `outbox-cleanup-tick` | unscheduled at startup | `maintenance.ts`                              |

`SIGTERM` / `SIGINT` stop the HTTP server, close the relay (in-flight deliveries finish or return to their queue),
close the event runtime, and exit.

## Logging

[`logger/index.ts`](../packages/common/src/logger/index.ts) exports the pino root logger and module-tagged child
loggers (`createLogger(module)`). `LOG_LEVEL` sets the level (default `info`); development uses `pino-pretty`,
production writes JSON to stdout. Failed Kysely queries are logged with the parameterized SQL text and without bound
parameters.
