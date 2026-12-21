-- Plain SQL outbox for versioned integration events, replacing millstream_queue_outbox.
-- Kept outside the `app_` prefix so drizzle-kit domain schema generation does not drop it.
CREATE TABLE IF NOT EXISTS "outbox_events" (
  "id" BIGSERIAL PRIMARY KEY,
  "event_id" TEXT NOT NULL,
  "event_name" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "correlation_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);--> statement-breakpoint
DROP TABLE IF EXISTS "millstream_queue_outbox" CASCADE;
