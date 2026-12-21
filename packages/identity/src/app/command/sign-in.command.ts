import { defineCommand, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { singleton } from "@app/common/di";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type UserRepository, injectUserRepo } from "../../adapters/user.repository";
import { AccountNotFoundError, IncorrectPasswordError, RateLimitedError, type SignInError } from "../../domain/auth.errors";
import { UserEmailSpecification } from "../../domain/user/specs/user-email.specification";
import { UserEmail, userEmailSchema } from "../../domain/user/user-email.value-object";
import type { AuthResult } from "../auth.dto";
import { type PasswordHasher, injectPasswordHasher } from "../password-hasher.port";
import { type RateLimiter, injectRateLimiter, retryAfterSeconds, SIGN_IN_RATE_LIMIT } from "../rate-limiter.port";
import { type SessionService, injectSessionService } from "../session.service";
import { toUserDTO } from "../user.mapper";

/** Wire schema used by the RPC port; the mediator schema below parses it into domain value objects. */
export const signInInput = z.object({
  email: userEmailSchema,
  // Not the new-password policy (that would lock out users if the policy tightens); only bounds what gets hashed.
  password: z.string().min(1, "Password is required").max(256),
});

/** Parsed command payload: the email value object is already validated by the input schema. */
export const signInCommand = signInInput.transform((input) => ({
  email: UserEmail.rehydrate(input.email),
  password: input.password,
}));

/** Signs in with email and password and starts a fresh session. */
export const SignInCommand = defineCommand("auth.sign-in", signInCommand, { public: true }).returns<Result<AuthResult, SignInError>>();
export type SignInCommand = RequestPayload<typeof SignInCommand>;

/** Returns RateLimitedError, RateLimiterUnavailableError, AccountNotFoundError or IncorrectPasswordError as Err values. */
@singleton()
export class SignInCommandHandler implements RequestHandler<typeof SignInCommand> {
  constructor(
    @injectUserRepo() private readonly users: UserRepository,
    @injectPasswordHasher() private readonly hasher: PasswordHasher,
    @injectRateLimiter() private readonly rateLimiter: RateLimiter,
    @injectSessionService() private readonly sessions: SessionService,
  ) {}

  async execute(command: SignInCommand): Promise<Result<AuthResult, SignInError>> {
    // Per-account bucket (keyed by email, whether or not it exists). No lockout, no IP blocking.
    const allowed = await this.rateLimiter.consume(SIGN_IN_RATE_LIMIT, command.email.value);
    if (Result.isError(allowed)) return Result.err(allowed.error);
    if (!allowed.value) {
      return Result.err(new RateLimitedError({ policy: "sign-in", retryAfterSeconds: retryAfterSeconds(SIGN_IN_RATE_LIMIT) }));
    }

    const user = await this.users.findOne(new UserEmailSpecification(command.email));
    // Explicit errors on purpose: clearer for users, and hiding existence is unreliable anyway (hash timing).
    if (!user) return Result.err(new AccountNotFoundError());
    if (!(await this.hasher.verify(user.passwordHash, command.password))) {
      return Result.err(new IncorrectPasswordError({ userId: user.id.value }));
    }

    const { session, token } = await this.sessions.start(user.id);
    return Result.ok({ user: toUserDTO(user), token, expiresAt: session.expiresAt });
  }
}
