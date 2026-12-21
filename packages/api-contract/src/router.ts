import { rpcQuery } from "@app/common/rpc";
import { createAuthRouter, createUserRouter, type IdentityApp, type SessionCookie } from "@app/identity";
import { createTodoRouter, type TodoApp } from "@app/todo";

export type AppRouterDeps = {
  readonly todo: TodoApp;
  readonly identity: IdentityApp;
  readonly sessionCookie?: SessionCookie;
};

/** The public RPC surface: one key per bounded context's RPC port. Clients are typed by {@link AppRouter}. */
export function createAppRouter({ todo, identity, sessionCookie }: AppRouterDeps) {
  const ping = rpcQuery.meta({ public: true }).handler(async () => "pong" as const);
  return {
    ping,
    auth: createAuthRouter(identity, { sessionCookie }),
    user: createUserRouter(identity),
    todo: createTodoRouter(todo),
  };
}

export type AppRouter = ReturnType<typeof createAppRouter>;
