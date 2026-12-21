import type { UserId } from "../user/user-id";

/** How long an idle session lives. Each use pushes the expiry out again (sliding). */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Write the new expiry at most this often, not on every request. */
export const SESSION_REFRESH_INTERVAL_MS = 60 * 60 * 1000;

export type SessionId = string & { readonly __brand: "SessionId" };

export function asSessionId(value: string): SessionId {
  return value.trim() as SessionId;
}

export type Session = {
  readonly id: SessionId;
  readonly userId: UserId;
  /** SHA-256 (hex); only the client ever holds the secret. */
  readonly secretHash: string;
  readonly expiresAt: Date;
  readonly refreshedAt: Date;
  readonly createdAt: Date;
};

/** Starts a brand-new session; never re-used across sign-ins. */
export function startSession(props: {
  readonly id: string;
  readonly userId: UserId;
  readonly secretHash: string;
  readonly at?: Date;
}): Session {
  const now = props.at ?? new Date();
  return {
    id: asSessionId(props.id),
    userId: props.userId,
    secretHash: props.secretHash,
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    refreshedAt: now,
    createdAt: now,
  };
}

export function isSessionExpired(session: Session, now = new Date()): boolean {
  return now.getTime() >= session.expiresAt.getTime();
}

/** Slides expiry forward when past the refresh interval; returns unchanged session when not due. */
export function refreshSessionIfDue(session: Session, now = new Date()): { readonly session: Session; readonly refreshed: boolean } {
  if (now.getTime() - session.refreshedAt.getTime() < SESSION_REFRESH_INTERVAL_MS) {
    return { session, refreshed: false };
  }
  return {
    session: {
      ...session,
      refreshedAt: now,
      expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    },
    refreshed: true,
  };
}
