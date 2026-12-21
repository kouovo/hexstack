import type { TxToken } from "@app/common/cqrs";

import { isSessionExpired, refreshSessionIfDue, startSession, type Session } from "../domain/session/session";
import type { UserId } from "../domain/user/user-id";
import type { SessionStore, UserReader } from "./ports";
import { generateSessionToken, parseSessionToken, secretHashMatches } from "./session-token";
import type { UserDTO } from "./user.dto";

export interface StartedSession {
  readonly session: Session;
  /** Give this to the client exactly once (cookie). It is never stored. */
  readonly token: string;
}

export interface ValidatedSession {
  readonly user: UserDTO;
  readonly session: Session;
  /** True when the expiry slid forward; the caller should re-issue the cookie. */
  readonly refreshed: boolean;
}

export interface SessionService {
  /** Always a brand-new session: never re-use one across sign-ins. */
  start(userId: UserId, options?: { readonly tx?: TxToken; readonly at?: Date }): Promise<StartedSession>;
  /** Expired sessions are deleted on sight. */
  validate(token: string, now?: Date): Promise<ValidatedSession | null>;
  revoke(sessionId: string): Promise<void>;
  revokeAll(userId: UserId): Promise<void>;
  deleteExpired(now?: Date): Promise<number>;
}

export function createSessionService(deps: {
  readonly sessionStore: SessionStore;
  readonly userReader: UserReader;
  readonly now?: () => Date;
}): SessionService {
  const clock = deps.now ?? (() => new Date());

  return {
    async start(userId, options = {}) {
      const { id, token, secretHash } = generateSessionToken();
      const session = startSession({ id, userId, secretHash, at: options.at ?? clock() });
      await deps.sessionStore.insert(session, options.tx);
      return { session, token };
    },

    async validate(token, now = clock()) {
      const parsed = parseSessionToken(token);
      if (!parsed) return null;

      const session = await deps.sessionStore.findById(parsed.id);
      if (!session || !secretHashMatches(session.secretHash, parsed.secret)) return null;
      if (isSessionExpired(session, now)) {
        await deps.sessionStore.delete(session.id);
        return null;
      }

      const user = await deps.userReader.findById(session.userId);
      if (!user) return null;

      const { session: nextSession, refreshed } = refreshSessionIfDue(session, now);
      if (refreshed) await deps.sessionStore.update(nextSession);
      return { user, session: nextSession, refreshed };
    },

    revoke: (sessionId) => deps.sessionStore.delete(sessionId),
    revokeAll: (userId) => deps.sessionStore.deleteByUserId(userId),
    deleteExpired: (now = clock()) => deps.sessionStore.deleteExpired(now),
  };
}
