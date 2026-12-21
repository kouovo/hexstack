import type { EventItem } from "@millstream/cqrs";

export interface DomainEventPublisher {
  publishMany(events: readonly EventItem[]): Promise<unknown>;
}
