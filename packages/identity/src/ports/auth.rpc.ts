import { currentPrincipal } from "@app/common/auth";
import { RequestContext } from "@app/common/context";
import { MEDIATOR, type Mediator } from "@app/common/cqrs";
import { container } from "@app/common/di";
import { reportRpcResult, rpcMutation, rpcQuery } from "@app/common/rpc";

import type { AuthResult, CurrentUserDTO } from "../app/auth.dto";
import { SignInCommand, signInInput } from "../app/command/sign-in.command";
import { SignOutAllCommand, SignOutCommand } from "../app/command/sign-out.command";
import { SignUpCommand, signUpInput } from "../app/command/sign-up.command";
import { GetCurrentUserQuery } from "../app/query/get-current-user.query";
import { serializeClearedSessionCookie, serializeSessionCookie } from "./session-cookie";

const mediator = () => container.resolve<Mediator>(MEDIATOR);

/** The token only ever travels in the HttpOnly cookie, never in a response body. */
function issueSession(headers: Headers | undefined, { user, token, expiresAt }: AuthResult) {
  headers?.append("set-cookie", serializeSessionCookie(token, expiresAt));
  return { user };
}

const signUp = rpcMutation
  .meta({ public: true })
  .input(signUpInput)
  .handler(async ({ input, context }) => {
    const clientKey = container.resolve(RequestContext).getClientAddress() ?? "unknown";
    const result = reportRpcResult(await mediator().execute(SignUpCommand, { ...input, clientKey }));
    return issueSession(context.resHeaders, result);
  });

const signIn = rpcMutation
  .meta({ public: true })
  .input(signInInput)
  .handler(async ({ input, context }) => {
    const result = reportRpcResult(await mediator().execute(SignInCommand, input));
    return issueSession(context.resHeaders, result);
  });

const signOut = rpcMutation.handler(async ({ context }) => {
  const principal = reportRpcResult(currentPrincipal());
  reportRpcResult(await mediator().execute(SignOutCommand, { sessionId: principal.sessionId }));
  context.resHeaders?.append("set-cookie", serializeClearedSessionCookie());
  return { ok: true as const };
});

const signOutAll = rpcMutation.handler(async ({ context }) => {
  const principal = reportRpcResult(currentPrincipal());
  reportRpcResult(await mediator().execute(SignOutAllCommand, { userId: principal.userId }));
  context.resHeaders?.append("set-cookie", serializeClearedSessionCookie());
  return { ok: true as const };
});

/** Public so clients can ask "am I signed in?" without a 401; null when anonymous. */
const me = rpcQuery.meta({ public: true }).handler(async (): Promise<CurrentUserDTO | null> => {
  const principal = container.resolve(RequestContext).getPrincipal();
  if (!principal) return null;
  return reportRpcResult(await mediator().query(GetCurrentUserQuery, { userId: principal.userId }));
});

export const authRouter = { signUp, signIn, signOut, signOutAll, me };
