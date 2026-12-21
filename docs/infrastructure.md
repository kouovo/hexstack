# Infrastructure

Shared infrastructure lives in [`@app/common`](../packages/common). Contexts depend on the ports; the adapters are
registered by [`registerInfrastructure()`](../packages/common/src/bootstrap/register.ts).

| Port                                                                              | Token                  | Adapter                                                                                              |
| --------------------------------------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------- |
| [`ApplicationTransactionPort`](../packages/common/src/cqrs/transaction.port.ts)   | `APPLICATION_TRANSACTION_PORT` | [`ApplicationTransactionAdapter`](../packages/common/src/db/application-transaction-adapter.ts) |
| [`JobDispatcher`](../packages/common/src/queue/queue.port.ts)                     | `JOB_DISPATCHER`       | [`BullMQJobDispatcher`](../packages/common/src/queue/bullmq/bullmq-job-dispatcher.adapter.ts)          |
| [`DomainEventPipeline`](../packages/common/src/events/pipeline.port.ts)           | `DOMAIN_EVENT_PIPELINE`| [`MillstreamDomainEventPipeline`](../packages/common/src/events/millstream/domain-event-pipeline.ts)   |

- [Queues and scheduled jobs](#queues-and-scheduled-jobs)
- [Logging](#logging)

## Queues and scheduled jobs

[`BullMQJobDispatcher`](../packages/common/src/queue/bullmq/bullmq-job-dispatcher.adapter.ts) implements `JobDispatcher`:
`enqueue`, `registerJob`, `scheduleRepeat`, `unscheduleRepeat`. With `enableWorkers: false` (the CLI) jobs can be
enqueued but no worker starts. Completed jobs are kept up to 1,000, failed jobs up to 5,000.

At API startup ([index.ts](../apps/api/src/index.ts), [maintenance.ts](../apps/api/src/maintenance.ts)):

| Job                                   | Schedule        | Owner                                                 |
| ------------------------------------- | --------------- | ----------------------------------------------------- |
| Outbox relay                          | continuous      | `common` (`DOMAIN_EVENT_PIPELINE`), every replica     |
| One worker per outbox subscription    | on demand       | `common` (`registerJobs`)                              |
| `session-cleanup-tick`                | hourly, cluster-wide | identity ([jobs.ts](../packages/identity/src/ports/jobs.ts)) |
| Retired `outbox-relay-tick`, `outbox-cleanup-tick` | removed at startup | apps/api                            |

`SIGTERM` / `SIGINT` stop the HTTP server, close the relay (in-flight deliveries finish or return to their queue),
and exit.

## Logging

[`logger/index.ts`](../packages/common/src/logger/index.ts) exports the pino root logger, module-tagged child loggers
(`createLogger(module)`), and `toFieldsLogger()`, which adapts pino to millstream's `{ debug, info, error }(msg, fields)`
shape. An `error` field becomes pino's serialized `err`. `LOG_LEVEL` sets the level (default `info`); development uses
`pino-pretty`, production writes JSON to stdout. Failed Kysely queries are logged with the parameterized SQL text and
without bound parameters.
