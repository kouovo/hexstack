import type { EventHandler } from "@app/common/events";
import { createLogger } from "@app/common/logger";

import type { UserRoleChangedEvent } from "../domain/user/events/user-role-changed.event";

export function createUserRoleChangedLogHandler(): EventHandler<UserRoleChangedEvent> {
  const logger = createLogger("user-role-changed");
  return ({ userId, previousRole, role }) => {
    logger.info({ userId, previousRole, role }, "user role changed");
  };
}
