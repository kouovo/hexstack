import { asSessionId, type Session } from "../domain/session/session";
import { asUserId } from "../domain/user/user-id";

export interface SessionRecord {
  readonly id: string;
  readonly user_id: string;
  readonly secret_hash: string;
  readonly expires_at: Date;
  readonly refreshed_at: Date;
  readonly created_at: Date;
}

const toDate = (value: Date | string): Date => new Date(value);

export function rowToSession(record: SessionRecord): Session {
  return {
    id: asSessionId(record.id),
    userId: asUserId(record.user_id),
    secretHash: record.secret_hash,
    expiresAt: toDate(record.expires_at),
    refreshedAt: toDate(record.refreshed_at),
    createdAt: toDate(record.created_at),
  };
}

export function sessionToRow(session: Session): SessionRecord {
  return {
    id: session.id,
    user_id: session.userId,
    secret_hash: session.secretHash,
    expires_at: session.expiresAt,
    refreshed_at: session.refreshedAt,
    created_at: session.createdAt,
  };
}
