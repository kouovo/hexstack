import postgres from "postgres";

import { env } from "../env";

export function requirePostgresUrl(): string {
  if (!env.POSTGRES_URL) throw new Error("POSTGRES_URL is required");
  return env.POSTGRES_URL;
}

/** Direct Postgres URL for session-dependent work (migrations); never routed through a transaction pooler. */
export function requireDirectPostgresUrl(): string {
  return env.POSTGRES_DIRECT_URL ?? requirePostgresUrl();
}

/** Creates a postgres.js client from explicit connection parameters. */
export function createPostgresClient(url = requirePostgresUrl(), options: { readonly prepare?: boolean } = {}) {
  return postgres(url, { prepare: options.prepare ?? env.POSTGRES_PREPARE });
}
