import type { AnyEventDefinition, EventPayload } from "@millstream/cqrs";

export interface EventMeta {
  /** Fixed when the domain created the event, the same on every transport: use it for idempotency. */
  readonly id: string;
  readonly correlationId?: string;
}

export type EventHandler<TPayload> = (event: TPayload, meta: EventMeta) => Promise<void> | void;

export interface EventSubscription<E extends AnyEventDefinition = AnyEventDefinition> {
  readonly event: E;
  readonly name: string;
  readonly handler: EventHandler<EventPayload<E>>;
}

export function subscribe<E extends AnyEventDefinition>(
  event: E,
  name: string,
  handler: EventHandler<EventPayload<E>>,
): EventSubscription<E> {
  return { event, name, handler };
}
