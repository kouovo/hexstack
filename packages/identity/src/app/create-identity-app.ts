import type { AuthorizationPolicy } from "@app/common/auth";
import { createCommand, createQuery, type AnyUseCase, type RunInTx } from "@app/common/cqrs";

import type { PasswordHasher, RateLimiter, SessionStore, UserReader, UserStore } from "./ports";
import { createSessionService } from "./session.service";
import {
  assignRoleSchema,
  getCurrentUserSchema,
  listUsersSchema,
  makeAssignRole,
  makeGetCurrentUser,
  makeListUsers,
  makeSignIn,
  makeSignOut,
  makeSignOutAll,
  makeSignUp,
  signInSchema,
  signOutAllSchema,
  signOutSchema,
  signUpSchema,
} from "./use-cases";

export type IdentityAppDeps = {
  readonly userStore: UserStore;
  readonly userReader: UserReader;
  readonly sessionStore: SessionStore;
  readonly hasher: PasswordHasher;
  readonly rateLimiter: RateLimiter;
  readonly runInTx: RunInTx;
  readonly authPolicy: AuthorizationPolicy;
  readonly now?: () => Date;
};

/** Composes all identity use cases and session operations with declared permissions and input parsing. */
export function createIdentityApp(deps: IdentityAppDeps) {
  const now = deps.now ?? (() => new Date());
  const sessions = createSessionService({
    sessionStore: deps.sessionStore,
    userReader: deps.userReader,
    now,
  });

  const signUp = createCommand({
    name: "auth.sign-up",
    auth: { public: true },
    policy: deps.authPolicy,
    schema: signUpSchema,
    handler: (_ctx, input) =>
      makeSignUp({
        userStore: deps.userStore,
        hasher: deps.hasher,
        rateLimiter: deps.rateLimiter,
        sessions,
        runInTx: deps.runInTx,
        now,
      })(input),
  });

  const signIn = createCommand({
    name: "auth.sign-in",
    auth: { public: true },
    policy: deps.authPolicy,
    schema: signInSchema,
    handler: (_ctx, input) =>
      makeSignIn({
        userStore: deps.userStore,
        hasher: deps.hasher,
        rateLimiter: deps.rateLimiter,
        sessions,
      })(input),
  });

  const signOut = createCommand({
    name: "auth.sign-out",
    auth: { permissions: {} },
    policy: deps.authPolicy,
    schema: signOutSchema,
    handler: (_ctx, input) => makeSignOut({ sessions })(input),
  });

  const signOutAll = createCommand({
    name: "auth.sign-out-all",
    auth: { permissions: {} },
    policy: deps.authPolicy,
    schema: signOutAllSchema,
    handler: (_ctx, input) => makeSignOutAll({ sessions })(input),
  });

  const assignRole = createCommand({
    name: "user.assign-role",
    auth: { permissions: { user: ["assignRole"] } },
    policy: deps.authPolicy,
    schema: assignRoleSchema,
    handler: (_ctx, input) => makeAssignRole({ userStore: deps.userStore, runInTx: deps.runInTx, now })(input),
  });

  const getCurrentUser = createQuery({
    name: "auth.current-user",
    auth: { permissions: {} },
    policy: deps.authPolicy,
    schema: getCurrentUserSchema,
    handler: (_ctx, input) => makeGetCurrentUser({ userReader: deps.userReader, authPolicy: deps.authPolicy })(input),
  });

  const listUsers = createQuery({
    name: "user.list",
    auth: { permissions: { user: ["list"] } },
    policy: deps.authPolicy,
    schema: listUsersSchema,
    handler: (_ctx, input) => makeListUsers({ userReader: deps.userReader })(input),
  });

  const useCases: readonly AnyUseCase[] = [signUp, signIn, signOut, signOutAll, assignRole, getCurrentUser, listUsers];

  return {
    signUp,
    signIn,
    signOut,
    signOutAll,
    assignRole,
    getCurrentUser,
    listUsers,
    sessions,
    useCases,
  } as const;
}

export type IdentityApp = ReturnType<typeof createIdentityApp>;
