import type { DomainEventDefinition, EventPayload, IntegrationEventDefinition } from "../ddd/events";

export interface EventMeta {
  /** Event id assigned when the domain or integration event was created: use it as idempotency key. */
  readonly id: string;
  readonly correlationId?: string;
}

export type EventHandler<TPayload> = (event: TPayload, meta: EventMeta) => Promise<void> | void;

/** In-process reaction to an internal domain event (runs after commit, best-effort). */
export interface DomainEventSubscription<E extends DomainEventDefinition = DomainEventDefinition> {
  readonly event: E;
  readonly name: string;
  readonly handler: EventHandler<EventPayload<E>>;
}

/** Durable outbox consumer of a versioned integration event (runs in BullMQ worker, at-least-once). */
export interface IntegrationEventSubscription<E extends IntegrationEventDefinition = IntegrationEventDefinition> {
  readonly event: E;
  /** Also serves as the BullMQ queue name: keep stable across deploys. */
  readonly name: string;
  readonly handler: EventHandler<EventPayload<E>>;
}

export function subscribeDomain<E extends DomainEventDefinition>(
  event: E,
  name: string,
  handler: EventHandler<EventPayload<E>>,
): DomainEventSubscription<E> {
  return { event, name, handler };
}

export function subscribeIntegration<E extends IntegrationEventDefinition>(
  event: E,
  name: string,
  handler: EventHandler<EventPayload<E>>,
): IntegrationEventSubscription<E> {
  return { event, name, handler };
}

/** Validates unique subscription names and groups subscriptions by event name. */
export function indexSubscriptions<T extends { readonly name: string; readonly event: { readonly name: string } }>(
  subscriptions: readonly T[],
  label: string,
): ReadonlyMap<string, readonly T[]> {
  const seenNames = new Set<string>();
  const byEvent = new Map<string, T[]>();
  for (const sub of subscriptions) {
    if (seenNames.has(sub.name)) {
      throw new Error(`${label} subscription already registered: ${sub.name}`);
    }
    seenNames.add(sub.name);
    byEvent.set(sub.event.name, [...(byEvent.get(sub.event.name) ?? []), sub]);
  }
  return byEvent;
}
