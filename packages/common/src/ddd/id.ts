import { customAlphabet } from "nanoid";

const ENTITY_ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789_-";
const ENTITY_ID_LAST_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
/** 16 chars ≈ 38^16; birthday collision stays negligible past 10M records. 7 chars collided around 300k. */
export const ENTITY_ID_SUFFIX_LENGTH = 16;
const generateSuffix = customAlphabet(ENTITY_ID_CHARS, ENTITY_ID_SUFFIX_LENGTH - 1);
const generateLastChar = customAlphabet(ENTITY_ID_LAST_CHARS, 1);

/**
 * `<prefix><16-char suffix>` usable as a Kubernetes label value / DNS-ish name: the suffix ends with an
 * alphanumeric character. The last character is drawn from the alphanumeric subset directly, so there is no
 * rejection loop; the distribution is the same as filtering a full-alphabet suffix for a trailing alphanumeric.
 */
export function generateId(prefix: string): string {
  return `${prefix}${generateSuffix()}${generateLastChar()}`;
}
