import type { CallContext } from "@app/common/context";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";

import type { SessionService } from "../app/session.service";
import { defaultSessionCookie, type SessionCookie } from "./session-cookie";

/**
 * Never rejects: each procedure decides (secure by default, `public: true` opts out). The role is read from the
 * user row on every request, so role changes apply immediately.
 */
export function createAuthenticateMiddleware(
  sessions: Pick<SessionService, "validate">,
  options: {
    readonly sessionCookie?: SessionCookie;
    readonly getCallContext: (c: Context) => CallContext;
    readonly setCallContext: (c: Context, next: CallContext) => void;
  },
) {
  const cookie = options.sessionCookie ?? defaultSessionCookie;

  return createMiddleware(async (c, next) => {
    // Never cache identity-dependent RPC responses or responses carrying Set-Cookie.
    c.header("cache-control", "no-store");
    let pendingCookie: string | undefined;
    const token = cookie.read(c.req.header("cookie"));
    if (token) {
      const result = await sessions.validate(token);
      if (result) {
        const current = options.getCallContext(c);
        options.setCallContext(c, {
          ...current,
          principal: { userId: result.user.id, sessionId: result.session.id, role: result.user.role },
        });
        // Sliding expiry: the row was extended, so extend the cookie too.
        if (result.refreshed) pendingCookie = cookie.serialize(token, result.session.expiresAt);
      } else {
        // Expired, revoked or forged: drop it so the browser stops sending it.
        pendingCookie = cookie.clear();
      }
    }
    await next();
    // Login/logout may replace or clear the cookie. Never let an old refresh/cleanup overwrite that decision.
    if (pendingCookie && !c.res.headers.getSetCookie().some((header) => header.startsWith(`${cookie.name}=`))) {
      c.header("set-cookie", pendingCookie, { append: true });
    }
  });
}
