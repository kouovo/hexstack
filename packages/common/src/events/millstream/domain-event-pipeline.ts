import { CORRELATION_ID, recoverer, Router } from "@millstream/core";
import { jsonEventMarshaler } from "@millstream/cqrs";
import { addForwarder } from "@millstream/forwarder";
import { otelMiddleware } from "@millstream/otel";
import { PgQueueSubscriber } from "@millstream/pg";

import type { SqlQueryBuilder } from "../../db/kysely";
import { createMillstreamDriver, OUTBOX_TOPIC } from "../../db/millstream";
import { env } from "../../env";
import { createLogger, toFieldsLogger } from "../../logger";
import type { JobDispatcher } from "../../queue/queue.port";
import type { OutboxJobData } from "../outbox-workers";
import type { DomainEventPipeline } from "../pipeline.port";
import type { EventSubscription } from "../subscription";

/**
 * outbox → relay → one BullMQ job per (event, subscription), on the queue named after the subscription; each retries
 * and fails on its own. The job id is derived from the event id: a relay crash between enqueue and delete does not enqueue twice.
 */
export class MillstreamDomainEventPipeline implements DomainEventPipeline {
  private readonly logger = createLogger("domain-event-pipeline");
  private router?: Router;
  private running?: Promise<void>;

  constructor(
    private readonly db: SqlQueryBuilder,
    private readonly routes: readonly EventSubscription[],
    private readonly dispatcher: JobDispatcher,
  ) {}

  /** Starts the relay once; a startup failure rejects here instead of being logged and swallowed. */
  async start(): Promise<void> {
    if (this.router && this.running) return this.awaitStarted(this.router, this.running);
    const log = toFieldsLogger(this.logger);
    const jobsOf = groupByEvent(this.routes);
    const outbox = new PgQueueSubscriber(createMillstreamDriver(this.db), {
      pollIntervalMs: env.OUTBOX_POLL_INTERVAL_MS,
      // A failed relay (Redis down) redelivers the same row in place; don't spin on it.
      resendIntervalMs: 1_000,
      logger: log,
    });

    const router = new Router({ logger: log });
    router.use(recoverer);
    addForwarder(router, {
      handlerName: "outbox-relay",
      forwarderTopic: OUTBOX_TOPIC,
      subscriber: outbox,
      middlewares: [otelMiddleware({ system: "postgresql" })],
      publisher: {
        publish: async (topic, ...messages) => {
          const jobs = jobsOf.get(topic);
          // An event written by a newer version: keep it in the outbox until a process that knows it relays it.
          if (!jobs) throw new Error(`No outbox subscription for ${topic}`);
          await Promise.all(
            messages.flatMap((msg) => {
              const data: OutboxJobData = {
                eventId: msg.uuid,
                correlationId: msg.metadata[CORRELATION_ID],
                payload: jsonEventMarshaler.unmarshal(msg),
              };
              return jobs.map((job) =>
                this.dispatcher.enqueue(job, data, {
                  jobId: `${job}__${msg.uuid}`,
                  attempts: env.DOMAIN_EVENT_JOB_ATTEMPTS,
                  backoffDelayMs: env.DOMAIN_EVENT_JOB_BACKOFF_MS,
                }),
              );
            }),
          );
        },
        close: async () => {},
      },
      // A row that is not an envelope can never be relayed; it would otherwise block the outbox forever.
      ackWhenCannotUnwrap: true,
    });

    this.router = router;
    // `run()` resolves only when the router stops; `router.running` resolves once every handler subscribed.
    this.running = router.run();
    await this.awaitStarted(router, this.running);
    this.logger.info({ routes: this.routes.length }, "outbox relay started");
  }

  async close(): Promise<void> {
    if (!this.router) return;
    await this.router.close();
    await this.running;
  }

  /** Waits for handlers to subscribe, but surfaces a startup rejection from `running` immediately. */
  private async awaitStarted(router: Router, running: Promise<void>): Promise<void> {
    await Promise.race([router.running, running]);
  }
}

function groupByEvent(routes: readonly EventSubscription[]): Map<string, string[]> {
  const byEvent = new Map<string, string[]>();
  for (const { event, name } of routes) byEvent.set(event.name, [...(byEvent.get(event.name) ?? []), name]);
  return byEvent;
}
