import { type ApplicationTransactionPort, injectApplicationTransaction } from "@app/common/cqrs";
import { defineCommand, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { singleton } from "@app/common/di";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { type UserRepository, injectUserRepo } from "../../adapters/user.repository";
import { RateLimitedError, type SignUpError } from "../../domain/auth.errors";
import { Password, passwordSchema } from "../../domain/user/password.value-object";
import { UserEmailSpecification } from "../../domain/user/specs/user-email.specification";
import { UserEmail, userEmailSchema } from "../../domain/user/user-email.value-object";
import { UserEntity } from "../../domain/user/user.entity";
import { EmailAlreadyRegisteredError } from "../../domain/user/user.errors";
import type { AuthResult } from "../auth.dto";
import { type PasswordHasher, injectPasswordHasher } from "../password-hasher.port";
import { type RateLimiter, injectRateLimiter, retryAfterSeconds, SIGN_UP_RATE_LIMIT } from "../rate-limiter.port";
import { type SessionService, type StartedSession, injectSessionService } from "../session.service";
import { toUserDTO } from "../user.mapper";

const signUpFields = z.object({
  email: userEmailSchema,
  password: passwordSchema,
});

/** Wire schema used by the RPC port (without the transport-supplied clientKey). */
export const signUpInput = signUpFields;

/** Parsed command payload: email and password value objects come straight from the input schema. */
export const signUpCommand = signUpFields
  .extend({
    /** Rate-limit key for an anonymous caller (client address). Filled in by the transport, never by the client. */
    clientKey: z.string().min(1),
  })
  .transform((input) => ({
    email: UserEmail.rehydrate(input.email),
    password: Password.rehydrate(input.password),
    clientKey: input.clientKey,
  }));

/** Registers a new member and starts their first session; rate-limited per client key. */
export const SignUpCommand = defineCommand("auth.sign-up", signUpCommand, { public: true }).returns<Result<AuthResult, SignUpError>>();
export type SignUpCommand = RequestPayload<typeof SignUpCommand>;

/** Returns RateLimitedError, EmailAlreadyRegisteredError or RateLimiterUnavailableError as Err values. */
@singleton()
export class SignUpCommandHandler implements RequestHandler<typeof SignUpCommand> {
  constructor(
    @injectUserRepo() private readonly users: UserRepository,
    @injectPasswordHasher() private readonly hasher: PasswordHasher,
    @injectRateLimiter() private readonly rateLimiter: RateLimiter,
    @injectSessionService() private readonly sessions: SessionService,
    @injectApplicationTransaction() private readonly transaction: ApplicationTransactionPort,
  ) {}

  async execute(command: SignUpCommand): Promise<Result<AuthResult, SignUpError>> {
    // Rate limit before any hashing: hashing is the expensive, abusable part.
    const allowed = await this.rateLimiter.consume(SIGN_UP_RATE_LIMIT, command.clientKey);
    if (Result.isError(allowed)) return Result.err(allowed.error);
    if (!allowed.value) {
      return Result.err(new RateLimitedError({ policy: "sign-up", retryAfterSeconds: retryAfterSeconds(SIGN_UP_RATE_LIMIT) }));
    }

    // Explicit message (no enumeration hiding): the unique index still guards the race below.
    const emailSpec = new UserEmailSpecification(command.email);
    if (await this.users.findOne(emailSpec)) {
      return Result.err(new EmailAlreadyRegisteredError({ detectedBy: "lookup" }));
    }

    const passwordHash = await this.hasher.hash(command.password); // outside the transaction: slow
    const user = UserEntity.signUp(command.email, passwordHash);

    // Account + first session commit together; an Err or throw rolls both back.
    const started = await this.transaction.run<StartedSession, EmailAlreadyRegisteredError>(async () => {
      const inserted = await this.users.insert(user);
      if (Result.isError(inserted)) return Result.err(inserted.error);
      return Result.ok(await this.sessions.start(user.id));
    });
    if (Result.isError(started)) return Result.err(started.error);

    const { session, token } = started.value;
    return Result.ok({ user: toUserDTO(user), token, expiresAt: session.expiresAt });
  }
}
