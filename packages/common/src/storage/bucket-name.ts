const STORAGE_BUCKET_PATTERN = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

/** Bucket names are 3–63 characters: lowercase letters, digits, dots and hyphens, starting and ending alphanumeric. */
export function isValidStorageBucket(bucket: string): boolean {
  return STORAGE_BUCKET_PATTERN.test(bucket);
}
