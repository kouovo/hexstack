import postgres from "postgres";

import type { DatabaseConfig } from "../env";

export function resolvePostgresUrl(config: Pick<DatabaseConfig, "url">): string {
  if (!config.url) throw new Error("POSTGRES_URL is required");
  return config.url;
}

/** Direct Postgres URL for session-dependent work (migrations); never routed through a transaction pooler. */
export function resolveDirectPostgresUrl(config: Pick<DatabaseConfig, "url" | "directUrl">): string {
  return config.directUrl ?? resolvePostgresUrl(config);
}

/** Creates a postgres.js client from explicit connection parameters. */
export function createPostgresClient(url: string, options: { readonly prepare?: boolean } = {}) {
  return postgres(url, { prepare: options.prepare ?? true });
}
