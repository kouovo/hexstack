import type { SqlQueryBuilder } from "@app/common/db";
import { getOutboxBacklog } from "@app/common/events";
import { createLogger } from "@app/common/logger";
import type { JobDispatcher } from "@app/common/queue";
import { scheduleSessionCleanup, type SessionService } from "@app/identity";
import { Result } from "better-result";

/** Ticks of the pre-direct-SQL outbox relay; their BullMQ schedulers would otherwise keep producing jobs. */
const RETIRED_TICK_JOBS = ["outbox-relay-tick", "outbox-cleanup-tick"];
const OUTBOX_BACKLOG_JOB = "outbox-backlog-check";
const OUTBOX_BACKLOG_INTERVAL_MS = 5 * 60_000;

const logger = createLogger("maintenance");

export type OutboxBacklogThresholds = {
  readonly warnCount: number;
  readonly warnAgeSeconds: number;
};

export type MaintenanceOptions = {
  readonly dispatcher: JobDispatcher;
  readonly sessions: SessionService;
  readonly db: SqlQueryBuilder;
  readonly outboxThresholds: OutboxBacklogThresholds;
};

/** BullMQ repeatable jobs: each tick runs once cluster-wide, whatever the replica count. */
export async function startMaintenanceScheduler({ dispatcher, sessions, db, outboxThresholds }: MaintenanceOptions): Promise<void> {
  for (const name of RETIRED_TICK_JOBS) await dispatcher.unscheduleRepeat(name);
  await scheduleSessionCleanup(dispatcher, sessions);

  dispatcher.registerJob(OUTBOX_BACKLOG_JOB, async () => {
    const stats = await getOutboxBacklog(db);
    if (stats.pending >= outboxThresholds.warnCount || stats.oldestAgeSeconds >= outboxThresholds.warnAgeSeconds) {
      logger.warn({ ...stats, ...outboxThresholds }, "outbox backlog exceeded threshold");
    } else {
      logger.debug(stats, "outbox backlog check ok");
    }
    return Result.ok();
  });
  await dispatcher.scheduleRepeat(OUTBOX_BACKLOG_JOB, OUTBOX_BACKLOG_INTERVAL_MS);
}
