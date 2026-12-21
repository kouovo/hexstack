import { requirePrincipal } from "@app/common/auth";
import { reportRpcResult, rpcMutation, rpcQuery } from "@app/common/rpc";

import type { AuthResult, CurrentUserDTO } from "../app/auth.dto";
import type { IdentityApp } from "../app/create-identity-app";
import { signInInput, signUpInput } from "../app/use-cases";
import { defaultSessionCookie, type SessionCookie } from "./session-cookie";

export type AuthRouterOptions = {
  readonly sessionCookie?: SessionCookie;
};

/** The token only ever travels in the HttpOnly cookie, never in a response body. */
function issueSession(cookie: SessionCookie, headers: Headers | undefined, { user, token, expiresAt }: AuthResult) {
  headers?.append("set-cookie", cookie.serialize(token, expiresAt));
  return { user };
}

/** Inbound oRPC port for authentication; closes over the typed IdentityApp. */
export function createAuthRouter(app: IdentityApp, options: AuthRouterOptions = {}) {
  const cookie = options.sessionCookie ?? defaultSessionCookie;

  return {
    signUp: rpcMutation
      .meta({ public: true })
      .input(signUpInput)
      .handler(async ({ input, context }) => {
        const clientKey = context.callContext.clientAddress ?? "unknown";
        const result = reportRpcResult(await app.signUp(context.callContext, { ...input, clientKey }));
        return issueSession(cookie, context.resHeaders, result);
      }),

    signIn: rpcMutation
      .meta({ public: true })
      .input(signInInput)
      .handler(async ({ input, context }) => {
        const result = reportRpcResult(await app.signIn(context.callContext, input));
        return issueSession(cookie, context.resHeaders, result);
      }),

    signOut: rpcMutation.handler(async ({ context }) => {
      const principal = reportRpcResult(requirePrincipal(context.callContext));
      reportRpcResult(await app.signOut(context.callContext, { sessionId: principal.sessionId }));
      context.resHeaders?.append("set-cookie", cookie.clear());
      return { ok: true as const };
    }),

    signOutAll: rpcMutation.handler(async ({ context }) => {
      const principal = reportRpcResult(requirePrincipal(context.callContext));
      reportRpcResult(await app.signOutAll(context.callContext, { userId: principal.userId }));
      context.resHeaders?.append("set-cookie", cookie.clear());
      return { ok: true as const };
    }),

    /** Public so clients can ask "am I signed in?" without a 401; null when anonymous. */
    me: rpcQuery.meta({ public: true }).handler(async ({ context }): Promise<CurrentUserDTO | null> => {
      const principal = context.callContext.principal;
      if (!principal) return null;
      return reportRpcResult(await app.getCurrentUser(context.callContext, { userId: principal.userId }));
    }),
  };
}

export type AuthRouter = ReturnType<typeof createAuthRouter>;
