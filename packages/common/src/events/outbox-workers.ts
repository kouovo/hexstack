import { Result } from "better-result";

import type { JobDispatcher } from "../queue/queue.port";
import { z } from "../zod";
import { indexSubscriptions, type IntegrationEventSubscription } from "./subscription";

/** What the relay enqueues per (integration event, subscription): the raw JSON payload plus EventMeta fields. */
export const outboxJobDataSchema = z.object({
  eventId: z.string(),
  correlationId: z.string().optional(),
  payload: z.unknown(),
});

export type OutboxJobData = z.infer<typeof outboxJobDataSchema>;

/** One BullMQ worker per integration subscription, on the queue named after it. Payload is parsed with the event schema. */
export function registerIntegrationWorkers(subscriptions: readonly IntegrationEventSubscription[], dispatcher: JobDispatcher): void {
  // Validates unique queue names up front.
  indexSubscriptions(subscriptions, "Integration event");
  for (const { event, name, handler } of subscriptions) {
    dispatcher.registerJob(name, async (data) => {
      const { eventId, correlationId, payload } = outboxJobDataSchema.parse(data);
      const parsed = event.schema.parse(payload);
      await handler(parsed, { id: eventId, correlationId });
      return Result.ok();
    });
  }
}
