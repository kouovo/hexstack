import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

import type { PasswordHasher } from "../app/ports";
import { revealPassword, type Password } from "../domain/user/password";
import { asPasswordHash, revealPasswordHash, type PasswordHash } from "../domain/user/password-hash";

const argon2Async = promisify(argon2);

/** Argon2id, 16 MiB, 3 passes, parallelism 1, 16-byte salt, 32-byte tag. Raise `memory` to harden. */
export const ARGON2_PARAMS = { memory: 16 * 1024, passes: 3, parallelism: 1, tagLength: 32, saltLength: 16 } as const;

const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

/** PHC strings use unpadded standard base64. */
const b64 = (bytes: Buffer) => bytes.toString("base64").replace(/=+$/, "");

/**
 * Runs on the libuv threadpool, so hashing never blocks the event loop. PHC output lets parameters change later
 * without breaking stored hashes.
 */
export function createArgon2PasswordHasher(): PasswordHasher {
  return {
    async hash(password: Password): Promise<PasswordHash> {
      const salt = randomBytes(ARGON2_PARAMS.saltLength);
      const { memory, passes, parallelism, tagLength } = ARGON2_PARAMS;
      const tag = await argon2Async("argon2id", {
        message: revealPassword(password),
        nonce: salt,
        memory,
        passes,
        parallelism,
        tagLength,
      });
      return asPasswordHash(`$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${b64(salt)}$${b64(tag)}`);
    },

    async verify(hash: PasswordHash, candidate: string): Promise<boolean> {
      const raw = revealPasswordHash(hash);
      if (raw.length > 512) return false;
      const match = PHC.exec(raw);
      if (!match) return false;
      const [, m, t, p, saltB64, tagB64] = match;
      const memory = Number(m);
      const passes = Number(t);
      const parallelism = Number(p);
      const nonce = Buffer.from(saltB64!, "base64");
      const expected = Buffer.from(tagB64!, "base64");
      // Stored hashes are trusted, but a corrupt/hostile PHC string must not ask libuv for unbounded work.
      if (
        ![memory, passes, parallelism].every(Number.isSafeInteger) ||
        parallelism < 1 ||
        parallelism > 4 ||
        memory < 8 * parallelism ||
        memory > 65_536 ||
        passes < 1 ||
        passes > 10 ||
        nonce.length < 8 ||
        nonce.length > 64 ||
        expected.length < 16 ||
        expected.length > 64 ||
        b64(nonce) !== saltB64 ||
        b64(expected) !== tagB64
      ) {
        return false;
      }
      const actual = await argon2Async("argon2id", {
        message: candidate,
        nonce,
        memory,
        passes,
        parallelism,
        tagLength: expected.length,
      });
      return timingSafeEqual(actual, expected);
    },
  };
}
