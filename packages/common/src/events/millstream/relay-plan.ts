import { CORRELATION_ID, type Message } from "@millstream/core";
import { jsonEventMarshaler } from "@millstream/cqrs";

import type { EnqueueOptions } from "../../queue/queue.port";
import type { OutboxJobData } from "../outbox-workers";
import type { EventSubscription } from "../subscription";

export type PlannedOutboxJob = {
  readonly queue: string;
  readonly data: OutboxJobData;
  readonly options: Pick<EnqueueOptions, "jobId" | "attempts" | "backoffDelayMs">;
};

export type OutboxRelayPlan =
  | { readonly kind: "dispatch"; readonly jobs: readonly PlannedOutboxJob[] }
  | { readonly kind: "unknownEvent"; readonly topic: string };

/** Groups outbox subscription names by event wire name. */
export function groupSubscriptionsByEvent(routes: readonly EventSubscription[]): ReadonlyMap<string, readonly string[]> {
  const byEvent = new Map<string, string[]>();
  for (const { event, name } of routes) {
    byEvent.set(event.name, [...(byEvent.get(event.name) ?? []), name]);
  }
  return byEvent;
}

/** Pure relay decision: maps one outbox topic batch to deterministic BullMQ job descriptors or defers unknown events. */
export function planOutboxDelivery(
  topic: string,
  messages: readonly Message[],
  subscriptionsByEvent: ReadonlyMap<string, readonly string[]>,
  retryPolicy: { readonly attempts: number; readonly backoffDelayMs: number },
): OutboxRelayPlan {
  const queues = subscriptionsByEvent.get(topic);
  if (!queues || queues.length === 0) {
    return { kind: "unknownEvent", topic };
  }

  const jobs: PlannedOutboxJob[] = [];
  for (const msg of messages) {
    const data: OutboxJobData = {
      eventId: msg.uuid,
      correlationId: msg.metadata[CORRELATION_ID],
      payload: jsonEventMarshaler.unmarshal(msg),
    };
    for (const queue of queues) {
      jobs.push({
        queue,
        data,
        options: {
          jobId: `${queue}__${msg.uuid}`,
          attempts: retryPolicy.attempts,
          backoffDelayMs: retryPolicy.backoffDelayMs,
        },
      });
    }
  }
  return { kind: "dispatch", jobs };
}
