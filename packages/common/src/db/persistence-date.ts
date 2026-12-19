/**
 * Converts a date to its ISO string for persistence; null and undefined pass through unchanged.
 * Strings are returned as-is (already serialized).
 */
export function toPersistenceDate(value: Date | string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : value;
}

/** Parses a persisted timestamp (driver strings included) into a Date. */
export function fromPersistenceDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Parses a nullable persisted timestamp; null and undefined both become undefined. */
export function fromNullablePersistenceDate(value: Date | string | null | undefined): Date | undefined {
  if (value === undefined || value === null) return undefined;

  return fromPersistenceDate(value);
}
