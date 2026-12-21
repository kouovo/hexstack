import { recoverer, Router, type Logger as FieldsLogger, type Subscriber } from "@millstream/core";
import { addForwarder } from "@millstream/forwarder";
import { PgQueueSubscriber } from "@millstream/pg";

import type { SqlQueryBuilder } from "../../db/kysely";
import { createMillstreamDriver, OUTBOX_TOPIC } from "../../db/millstream";
import { env } from "../../env";
import { createLogger, toFieldsLogger } from "../../logger";
import type { JobDispatcher } from "../../queue/queue.port";
import type { DomainEventPipeline } from "../pipeline.port";
import type { EventSubscription } from "../subscription";
import { groupSubscriptionsByEvent, planOutboxDelivery } from "./relay-plan";

export type MillstreamPipelineOptions = {
  readonly db: SqlQueryBuilder;
  readonly routes: readonly EventSubscription[];
  readonly dispatcher: JobDispatcher;
  readonly pollIntervalMs?: number;
  readonly jobAttempts?: number;
  readonly jobBackoffMs?: number;
  readonly logger?: FieldsLogger;
  /** Injectable subscriber factory for deterministic tests without module mocking. */
  readonly createSubscriber?: (logger: FieldsLogger) => Subscriber;
};

async function awaitStarted(activeRouter: Router, activeRun: Promise<void>): Promise<void> {
  await Promise.race([activeRouter.running, activeRun]);
}

/**
 * outbox -> relay -> one BullMQ job per (event, subscription), on the queue named after the subscription.
 * The job id is derived from the event id so a relay crash between enqueue and delete does not enqueue twice.
 */
export function createMillstreamDomainEventPipeline(options: MillstreamPipelineOptions): DomainEventPipeline {
  const baseLogger = createLogger("domain-event-pipeline");
  const log = options.logger ?? toFieldsLogger(baseLogger);
  const pollIntervalMs = options.pollIntervalMs ?? env.OUTBOX_POLL_INTERVAL_MS;
  const retryPolicy = {
    attempts: options.jobAttempts ?? env.DOMAIN_EVENT_JOB_ATTEMPTS,
    backoffDelayMs: options.jobBackoffMs ?? env.DOMAIN_EVENT_JOB_BACKOFF_MS,
  };
  const subscriptionsByEvent = groupSubscriptionsByEvent(options.routes);

  let router: Router | undefined;
  let running: Promise<void> | undefined;

  return {
    async start(): Promise<void> {
      if (router && running) return awaitStarted(router, running);
      const outbox =
        options.createSubscriber?.(log) ??
        new PgQueueSubscriber(createMillstreamDriver(options.db), {
          pollIntervalMs,
          // A failed relay (Redis down) redelivers the same row in place; don't spin on it.
          resendIntervalMs: 1_000,
          logger: log,
        });

      const nextRouter = new Router({ logger: log });
      nextRouter.use(recoverer);
      addForwarder(nextRouter, {
        handlerName: "outbox-relay",
        forwarderTopic: OUTBOX_TOPIC,
        subscriber: outbox,
        publisher: {
          publish: async (topic, ...messages) => {
            const plan = planOutboxDelivery(topic, messages, subscriptionsByEvent, retryPolicy);
            if (plan.kind === "unknownEvent") {
              // Event written by a newer version: keep it in the outbox until a process that knows it relays it.
              throw new Error(`No outbox subscription for ${plan.topic}`);
            }
            await Promise.all(plan.jobs.map((job) => options.dispatcher.enqueue(job.queue, job.data, job.options)));
          },
          close: async () => {},
        },
        // A row that is not an envelope can never be relayed; it would otherwise block the outbox forever.
        ackWhenCannotUnwrap: true,
      });

      router = nextRouter;
      running = nextRouter.run();
      await awaitStarted(nextRouter, running);
      baseLogger.info({ routes: options.routes.length }, "outbox relay started");
    },

    async close(): Promise<void> {
      if (!router) return;
      await router.close();
      await running;
      router = undefined;
      running = undefined;
    },
  };
}
