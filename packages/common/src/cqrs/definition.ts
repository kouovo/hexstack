import type { InferInput, InferOutput, StandardSchemaV1 } from "@millstream/cqrs";
import {
  defineCommand as defineBaseCommand,
  defineQuery as defineBaseQuery,
  type AnyCommandDefinition,
  type AnyQueryDefinition,
  type CommandDefinition,
  type QueryDefinition,
} from "@millstream/cqrs/mediator";

import type { Permissions } from "../auth";

/**
 * How a use case is reached: anonymously, or by a signed-in caller whose role grants `permissions`.
 * An empty `permissions` object means any signed-in caller; a missing declaration is denied at runtime.
 */
export type RequestAuth = { readonly public: true } | { readonly permissions: Permissions };

const authByDefinition = new WeakMap<object, RequestAuth>();

export function requestAuthOf(definition: object): RequestAuth | undefined {
  return authByDefinition.get(definition);
}

function tagAuth<D extends object>(definition: D, auth: RequestAuth): D {
  authByDefinition.set(definition, auth);
  return definition;
}

export function defineCommand<S extends StandardSchemaV1>(
  name: string,
  schema: S,
  auth: RequestAuth,
): CommandDefinition<InferOutput<S>, InferInput<S>, void>;
export function defineCommand<TInput, TResult = void>(name: string, auth: RequestAuth): CommandDefinition<TInput, TInput, TResult>;
export function defineCommand(name: string, schemaOrAuth: unknown, maybeAuth?: RequestAuth): AnyCommandDefinition {
  const definition = maybeAuth === undefined ? defineBaseCommand(name) : defineBaseCommand(name, schemaOrAuth as StandardSchemaV1);
  return tagAuth(definition, (maybeAuth ?? schemaOrAuth) as RequestAuth);
}

export function defineQuery<S extends StandardSchemaV1>(
  name: string,
  schema: S,
  auth: RequestAuth,
): QueryDefinition<InferOutput<S>, InferInput<S>, unknown>;
export function defineQuery<TInput, TResult>(name: string, auth: RequestAuth): QueryDefinition<TInput, TInput, TResult>;
export function defineQuery(name: string, schemaOrAuth: unknown, maybeAuth?: RequestAuth): AnyQueryDefinition {
  const definition = maybeAuth === undefined ? defineBaseQuery(name) : defineBaseQuery(name, schemaOrAuth as StandardSchemaV1);
  return tagAuth(definition, (maybeAuth ?? schemaOrAuth) as RequestAuth);
}
