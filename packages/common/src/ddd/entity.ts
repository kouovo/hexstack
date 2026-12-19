import type { AnyEventDefinition, EventInput, EventItem } from "@millstream/cqrs";

import { generateId } from "./id";
import type { IdentifierValue } from "./identifiers";

/** State shared by every entity: its typed identifier. */
export interface EntityState<Id extends IdentifierValue = IdentifierValue> {
  id: Id;
}

export abstract class Entity<TEntityState extends EntityState<TId>, TId extends IdentifierValue = TEntityState["id"]> {
  protected constructor(protected readonly state: TEntityState) {}

  get id(): TId {
    return this.state.id;
  }
}

export abstract class AggregateRoot<TEntityState extends EntityState<TId>, TId extends IdentifierValue = TEntityState["id"]> extends Entity<
  TEntityState,
  TId
> {
  private readonly domainEvents: EventItem[] = [];

  /** Records a domain event; the event id is fixed here, so every transport carries the same message uuid. */
  protected addDomainEvent<E extends AnyEventDefinition>(event: E, payload: EventInput<E>): void {
    this.domainEvents.push(event.of(payload, { uuid: generateId("event") }));
  }

  /** True while events recorded since the last {@link clearDomainEvents} are waiting to be collected. */
  hasDomainEvents(): boolean {
    return this.domainEvents.length > 0;
  }

  /** Removes and returns every recorded event; the aggregate starts a fresh event list. */
  clearDomainEvents(): EventItem[] {
    const events = [...this.domainEvents];
    this.domainEvents.length = 0;
    return events;
  }
}
