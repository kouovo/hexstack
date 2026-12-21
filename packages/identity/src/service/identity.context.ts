import type { BoundedContext } from "@app/common/service";

import { Argon2PasswordHasher } from "../adapters/argon2-password-hasher";
import { RedisTokenBucketRateLimiter } from "../adapters/redis-rate-limiter";
import { KyselySessionRepository } from "../adapters/session.repository";
import { SESSION_REPO } from "../adapters/session.repository";
import { KyselyUserReader } from "../adapters/user.reader";
import { USER_READER } from "../adapters/user.reader";
import { KyselyUserRepository } from "../adapters/user.repository";
import { USER_REPO } from "../adapters/user.repository";
import { IDENTITY_HANDLERS } from "../app/app";
import { PASSWORD_HASHER } from "../app/password-hasher.port";
import { RATE_LIMITER } from "../app/rate-limiter.port";
import { identityPermissionDeclaration } from "../domain/rbac/permissions";
import { IDENTITY_SUBSCRIPTIONS } from "../ports/events";
import { IDENTITY_PUBLIC_ERRORS } from "../ports/public-errors";

export const identityContext: BoundedContext = {
  name: "identity",
  /** Needs registerRedis() (rate limiter). */
  registerAdapters(container) {
    container.registerSingleton(USER_REPO, KyselyUserRepository);
    container.registerSingleton(USER_READER, KyselyUserReader);
    container.registerSingleton(SESSION_REPO, KyselySessionRepository);
    container.registerSingleton(PASSWORD_HASHER, Argon2PasswordHasher);
    container.registerSingleton(RATE_LIMITER, RedisTokenBucketRateLimiter);
  },
  permissions: identityPermissionDeclaration,
  handlers: IDENTITY_HANDLERS,
  subscriptions: IDENTITY_SUBSCRIPTIONS,
  publicErrors: IDENTITY_PUBLIC_ERRORS,
};
