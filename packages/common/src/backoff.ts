/** Resolves after `ms` milliseconds. */
export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Equal jitter: half the delay is fixed, the other half scales with `random` (0..1), so retries that started
 * together do not retry in lockstep. The caller supplies the random value.
 */
export const equalJitterMs = (ms: number, random: number): number => ms / 2 + random * (ms / 2);
