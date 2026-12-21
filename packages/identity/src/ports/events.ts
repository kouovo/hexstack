import { subscribeDomain, type DomainEventSubscription, type IntegrationEventSubscription } from "@app/common/events";

import { createUserRoleChangedLogHandler } from "../app/event-handlers";
import { UserRoleChangedEvent } from "../domain/user/events/user-role-changed.event";

/** In-process reactions to internal identity domain events (post-commit, best-effort). */
export function createIdentityDomainSubscriptions(): readonly DomainEventSubscription[] {
  return [subscribeDomain(UserRoleChangedEvent, "identity.user-role-changed.log", createUserRoleChangedLogHandler())];
}

/** Durable outbox consumers of identity integration events (none yet). */
export function createIdentityIntegrationSubscriptions(): readonly IntegrationEventSubscription[] {
  return [];
}
