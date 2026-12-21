import type { AuthorizationPolicy } from "@app/common/auth";
import type { RunInTx } from "@app/common/cqrs";
import { NotFoundError } from "@app/common/errors";
import { type Cursor, cursorInputSchema, decodeCursor } from "@app/common/pagination";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import {
  AccountNotFoundError,
  IncorrectPasswordError,
  RateLimitedError,
  SessionUserMissingError,
  type SignInError,
  type SignUpError,
} from "../domain/auth.errors";
import { roleSchema } from "../domain/rbac/permissions";
import { asPassword, passwordSchema } from "../domain/user/password";
import { changeUserRole, signUpUser, type User } from "../domain/user/user";
import { asUserEmail, userEmailSchema } from "../domain/user/user-email";
import { asUserId, userIdSchema } from "../domain/user/user-id";
import { EmailAlreadyRegisteredError } from "../domain/user/user.errors";
import type { AuthResult, CurrentUserDTO } from "./auth.dto";
import {
  retryAfterSeconds,
  SIGN_IN_RATE_LIMIT,
  SIGN_UP_RATE_LIMIT,
  type PasswordHasher,
  type RateLimiter,
  type UserReader,
  type UserStore,
} from "./ports";
import type { SessionService, StartedSession } from "./session.service";
import type { UserDTO, UserPage } from "./user.dto";
import { toUserDTO } from "./user.mapper";

// --- Wire & parsed schemas ---

export const signUpInput = z.object({
  email: userEmailSchema,
  password: passwordSchema,
});

export const signUpSchema = signUpInput
  .extend({
    /** Rate-limit key for an anonymous caller (client address). Filled in by the transport, never by the client. */
    clientKey: z.string().min(1),
  })
  .transform((input) => ({
    email: asUserEmail(input.email),
    password: asPassword(input.password),
    clientKey: input.clientKey,
  }));

export const signInInput = z.object({
  email: userEmailSchema,
  // Not the new-password policy (that would lock out users if the policy tightens); only bounds what gets hashed.
  password: z.string().min(1, "Password is required").max(256),
});

export const signInSchema = signInInput.transform((input) => ({
  email: asUserEmail(input.email),
  password: input.password,
}));

export const signOutSchema = z.object({
  sessionId: z.string().min(1),
});

export const signOutAllSchema = z
  .object({
    userId: userIdSchema,
  })
  .transform((input) => ({
    userId: asUserId(input.userId),
  }));

export const assignRoleInput = z.object({
  userId: userIdSchema,
  role: roleSchema,
});

export const assignRoleSchema = assignRoleInput.transform((input) => ({
  userId: asUserId(input.userId),
  role: input.role,
}));

export const getCurrentUserSchema = z
  .object({
    userId: userIdSchema,
  })
  .transform((input) => ({
    userId: asUserId(input.userId),
  }));

export const listUsersInput = z.object({
  email: userEmailSchema.optional(),
  limit: z.number().int().min(1).max(100).default(50),
  cursor: cursorInputSchema.optional(),
});

export const listUsersSchema = listUsersInput.transform((input, ctx) => {
  let cursor: Cursor | undefined;
  if (input.cursor !== undefined) {
    cursor = decodeCursor(input.cursor);
    if (cursor === undefined) {
      ctx.addIssue({ code: "custom", path: ["cursor"], message: "Invalid cursor" });
      return z.NEVER;
    }
  }
  return {
    ...(input.email === undefined ? {} : { email: asUserEmail(input.email) }),
    limit: input.limit,
    ...(cursor === undefined ? {} : { cursor }),
  };
});

// --- Use-case factories ---

export function makeSignUp(deps: {
  readonly userStore: UserStore;
  readonly hasher: PasswordHasher;
  readonly rateLimiter: RateLimiter;
  readonly sessions: SessionService;
  readonly runInTx: RunInTx;
  readonly now: () => Date;
}) {
  return async (input: z.output<typeof signUpSchema>): Promise<Result<AuthResult, SignUpError>> => {
    // Rate limit before any hashing: hashing is the expensive, abusable part.
    const allowed = await deps.rateLimiter.consume(SIGN_UP_RATE_LIMIT, input.clientKey);
    if (Result.isError(allowed)) return Result.err(allowed.error);
    if (!allowed.value) {
      return Result.err(new RateLimitedError({ policy: "sign-up", retryAfterSeconds: retryAfterSeconds(SIGN_UP_RATE_LIMIT) }));
    }

    // Explicit message (no enumeration hiding): the unique index still guards the race below.
    if (await deps.userStore.findByEmail(input.email)) {
      return Result.err(new EmailAlreadyRegisteredError({ detectedBy: "lookup" }));
    }

    const passwordHash = await deps.hasher.hash(input.password); // outside the transaction: slow
    const now = deps.now();
    const { user, events } = signUpUser(input.email, passwordHash, { at: now });

    // Account + first session commit together; an Err or throw rolls both back.
    const started = await deps.runInTx<StartedSession, EmailAlreadyRegisteredError>(async (tx) => {
      const inserted = await deps.userStore.insert(tx, user);
      if (Result.isError(inserted)) return Result.err(inserted.error);
      const session = await deps.sessions.start(user.id, { tx, at: now });
      return Result.ok({ value: session, domainEvents: events });
    });
    if (Result.isError(started)) return Result.err(started.error);

    const { session, token } = started.value;
    return Result.ok({ user: toUserDTO(user), token, expiresAt: session.expiresAt });
  };
}

export function makeSignIn(deps: {
  readonly userStore: UserStore;
  readonly hasher: PasswordHasher;
  readonly rateLimiter: RateLimiter;
  readonly sessions: SessionService;
}) {
  return async (input: z.output<typeof signInSchema>): Promise<Result<AuthResult, SignInError>> => {
    // Per-account bucket (keyed by email, whether or not it exists). No lockout, no IP blocking.
    const allowed = await deps.rateLimiter.consume(SIGN_IN_RATE_LIMIT, input.email);
    if (Result.isError(allowed)) return Result.err(allowed.error);
    if (!allowed.value) {
      return Result.err(new RateLimitedError({ policy: "sign-in", retryAfterSeconds: retryAfterSeconds(SIGN_IN_RATE_LIMIT) }));
    }

    const user = await deps.userStore.findByEmail(input.email);
    if (!user) return Result.err(new AccountNotFoundError());
    if (!(await deps.hasher.verify(user.passwordHash, input.password))) {
      return Result.err(new IncorrectPasswordError({ userId: user.id }));
    }

    const { session, token } = await deps.sessions.start(user.id);
    return Result.ok({ user: toUserDTO(user), token, expiresAt: session.expiresAt });
  };
}

export function makeSignOut(deps: { readonly sessions: SessionService }) {
  return async (input: z.output<typeof signOutSchema>): Promise<Result<void, never>> => {
    await deps.sessions.revoke(input.sessionId);
    return Result.ok();
  };
}

export function makeSignOutAll(deps: { readonly sessions: SessionService }) {
  return async (input: z.output<typeof signOutAllSchema>): Promise<Result<void, never>> => {
    await deps.sessions.revokeAll(input.userId);
    return Result.ok();
  };
}

export function makeAssignRole(deps: { readonly userStore: UserStore; readonly runInTx: RunInTx; readonly now: () => Date }) {
  return async (input: z.output<typeof assignRoleSchema>): Promise<Result<UserDTO, NotFoundError>> => {
    const saved = await deps.runInTx<User, NotFoundError>(async (tx) => {
      const current = await deps.userStore.findById(tx, input.userId);
      if (!current) return Result.err(new NotFoundError(`User ${input.userId} not found`));
      const { user: next, changed, events } = changeUserRole(current, input.role, deps.now());
      if (changed) await deps.userStore.update(tx, next);
      return Result.ok({ value: next, domainEvents: events });
    });
    return saved.map(toUserDTO);
  };
}

export function makeGetCurrentUser(deps: { readonly userReader: UserReader; readonly authPolicy: AuthorizationPolicy }) {
  return async (input: z.output<typeof getCurrentUserSchema>): Promise<Result<CurrentUserDTO, SessionUserMissingError>> => {
    const user = await deps.userReader.findById(input.userId);
    if (!user) return Result.err(new SessionUserMissingError({ userId: input.userId }));
    return Result.ok({ user, permissions: deps.authPolicy.effectivePermissions(user.role) });
  };
}

export function makeListUsers(deps: { readonly userReader: UserReader }) {
  return async (input: z.output<typeof listUsersSchema>): Promise<Result<UserPage, never>> => {
    const page = await deps.userReader.list({
      ...(input.email === undefined ? {} : { email: input.email }),
      limit: input.limit,
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    });
    return Result.ok(page);
  };
}
