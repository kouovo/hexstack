import { sql, type RawBuilder } from "kysely";

const POSTGRES_NUL_REPLACEMENT = "\uFFFD";

/**
 * Serializes `value` to JSON for Postgres jsonb columns. NUL characters are replaced with U+FFFD because
 * Postgres text cannot store NUL. Throws for values JSON cannot represent (cycles, BigInt).
 */
export function stringifyPersistenceJson(value: unknown): string {
  return JSON.stringify(value, (_key, currentValue: unknown) =>
    typeof currentValue === "string" ? currentValue.replaceAll("\0", POSTGRES_NUL_REPLACEMENT) : currentValue,
  );
}

/**
 * Binds `value` as jsonb; null and undefined pass through unchanged.
 * Written as text and cast because postgres.js would otherwise JSON-encode the string again for an inferred
 * jsonb parameter, silently storing a JSON string instead of an object.
 */
export function toPersistenceJson<T>(value: T | null | undefined): RawBuilder<T> | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;

  return sql`${stringifyPersistenceJson(value)}::text::jsonb`;
}
