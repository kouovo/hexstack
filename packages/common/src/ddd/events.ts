import type { AnyEventDefinition, EventInput, EventItem } from "@millstream/cqrs";

import { generateId } from "./id";

/** Creates a domain event with a pre-assigned id so every transport carries the same message uuid. */
export function createDomainEvent<E extends AnyEventDefinition>(event: E, payload: EventInput<E>, id?: string): EventItem {
  return event.of(payload, { uuid: id ?? generateId("event") });
}
