import { Result } from "better-result";

import { authorize, type AuthorizationError, type AuthorizationPolicy, type Permissions } from "../auth";
import type { CallContext } from "../context";
import { InvalidInputError } from "../errors/common.errors";
import type { z } from "../zod";

/**
 * How a use case is reached: anonymously (`public: true`), or by a signed-in caller whose role grants `permissions`.
 * An empty `permissions` object means any signed-in caller.
 */
export type UseCaseAuth = { readonly public: true } | { readonly permissions: Permissions };

export type UseCaseKind = "command" | "query";

export type UseCaseMeta = {
  readonly name: string;
  readonly kind: UseCaseKind;
  readonly auth: UseCaseAuth;
};

/** A callable application use case that carries its static auth metadata for contract checks. */
export type UseCase<TInput, TOutput, TError> = ((ctx: CallContext, input: TInput) => Promise<Result<TOutput, TError>>) & {
  readonly meta: UseCaseMeta;
};

/** Minimal shape inspected by permission contract tests across contexts. */
export type AnyUseCase = {
  readonly meta: UseCaseMeta;
};

/** Higher-order wrapper enforcing declared authorization before invoking the handler. */
export function withAuth<TInput, TOutput, TError>(
  policy: AuthorizationPolicy,
  auth: UseCaseAuth,
  handler: (ctx: CallContext, input: TInput) => Promise<Result<TOutput, TError>>,
): (ctx: CallContext, input: TInput) => Promise<Result<TOutput, TError | AuthorizationError>> {
  if ("public" in auth) return handler;
  return async (ctx, input) => {
    const allowed = authorize(policy, ctx, auth.permissions);
    if (Result.isError(allowed)) return allowed;
    return handler(ctx, input);
  };
}

/** Higher-order wrapper parsing raw input with a Zod schema before invoking the handler. */
export function withParse<S extends z.ZodType, TOutput, TError>(
  schema: S,
  handler: (ctx: CallContext, input: z.output<S>) => Promise<Result<TOutput, TError>>,
): (ctx: CallContext, input: z.input<S>) => Promise<Result<TOutput, TError | InvalidInputError>> {
  return async (ctx, rawInput) => {
    const parsed = schema.safeParse(rawInput);
    if (!parsed.success) {
      return Result.err(new InvalidInputError(parsed.error.issues[0]?.message ?? "Invalid input"));
    }
    return handler(ctx, parsed.data);
  };
}

function attachMeta<TInput, TOutput, TError>(
  fn: (ctx: CallContext, input: TInput) => Promise<Result<TOutput, TError>>,
  meta: UseCaseMeta,
): UseCase<TInput, TOutput, TError> {
  return Object.assign(fn, { meta });
}

type CreateUseCaseOptions<S extends z.ZodType, TOutput, TError> = {
  readonly name: string;
  readonly kind: UseCaseKind;
  readonly auth: UseCaseAuth;
  readonly policy: AuthorizationPolicy;
  readonly schema: S;
  readonly handler: (ctx: CallContext, input: z.output<S>) => Promise<Result<TOutput, TError>>;
};

type CreateTypedUseCaseOptions<TInput, TOutput, TError> = {
  readonly name: string;
  readonly kind: UseCaseKind;
  readonly auth: UseCaseAuth;
  readonly policy: AuthorizationPolicy;
  readonly handler: (ctx: CallContext, input: TInput) => Promise<Result<TOutput, TError>>;
};

export function createUseCase<S extends z.ZodType, TOutput, TError>(
  options: CreateUseCaseOptions<S, TOutput, TError>,
): UseCase<z.input<S>, TOutput, TError | AuthorizationError | InvalidInputError>;
export function createUseCase<TInput, TOutput, TError>(
  options: CreateTypedUseCaseOptions<TInput, TOutput, TError>,
): UseCase<TInput, TOutput, TError | AuthorizationError>;
export function createUseCase(options: {
  readonly name: string;
  readonly kind: UseCaseKind;
  readonly auth: UseCaseAuth;
  readonly policy: AuthorizationPolicy;
  readonly schema?: z.ZodType;
  readonly handler: (ctx: CallContext, input: any) => Promise<Result<any, any>>;
}): UseCase<any, any, any> {
  const meta: UseCaseMeta = { name: options.name, kind: options.kind, auth: options.auth };
  const parsed = options.schema ? withParse(options.schema, options.handler) : options.handler;
  const secured = withAuth(options.policy, options.auth, parsed);
  return attachMeta(secured, meta);
}

export function createCommand<S extends z.ZodType, TOutput, TError>(
  options: Omit<CreateUseCaseOptions<S, TOutput, TError>, "kind">,
): UseCase<z.input<S>, TOutput, TError | AuthorizationError | InvalidInputError>;
export function createCommand<TInput, TOutput, TError>(
  options: Omit<CreateTypedUseCaseOptions<TInput, TOutput, TError>, "kind">,
): UseCase<TInput, TOutput, TError | AuthorizationError>;
export function createCommand(options: any): UseCase<any, any, any> {
  return createUseCase({ ...options, kind: "command" });
}

export function createQuery<S extends z.ZodType, TOutput, TError>(
  options: Omit<CreateUseCaseOptions<S, TOutput, TError>, "kind">,
): UseCase<z.input<S>, TOutput, TError | AuthorizationError | InvalidInputError>;
export function createQuery<TInput, TOutput, TError>(
  options: Omit<CreateTypedUseCaseOptions<TInput, TOutput, TError>, "kind">,
): UseCase<TInput, TOutput, TError | AuthorizationError>;
export function createQuery(options: any): UseCase<any, any, any> {
  return createUseCase({ ...options, kind: "query" });
}
