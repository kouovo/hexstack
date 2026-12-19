/**
 * Spreads expiry (±`jitterRatio`) so entries filled together do not all expire, and reload, in the same instant.
 * `random` is in [0, 1); the caller supplies it (e.g. `Math.random()`), so the function is deterministic.
 * Always returns at least 1 second.
 */
export function jitteredTtlSeconds(baseSeconds: number, random: number, jitterRatio = 0.1): number {
  const spread = baseSeconds * jitterRatio;
  return Math.max(1, Math.round(baseSeconds + (random * 2 - 1) * spread));
}
