import { subscribe, type EventSubscriptions } from "@app/common/events";

import { createUserRoleChangedLogHandler } from "../app/event-handlers";
import { UserRoleChangedEvent } from "../domain/user/events/user-role-changed.event";

/** Inbound event port of the identity context. */
export function createIdentitySubscriptions(): EventSubscriptions {
  return {
    inProcess: [subscribe(UserRoleChangedEvent, "identity.user-role-changed.log", createUserRoleChangedLogHandler())],
    outbox: [],
  };
}

export const IDENTITY_OUTBOX_EVENTS = [] as const;
