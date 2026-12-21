import type { z } from "../zod";
import { generateId } from "./id";

/** Internal fact emitted by a bounded context's domain functions; dispatched in-process after commit. */
export type DomainEventDefinition<Name extends string = string, Schema extends z.ZodType = z.ZodType> = {
  readonly kind: "domain";
  readonly name: Name;
  readonly schema: Schema;
  create(payload: z.output<Schema>, id?: string): DomainEventItem<Name, z.output<Schema>>;
};

export type DomainEventItem<Name extends string = string, Payload = unknown> = {
  readonly kind: "domain";
  readonly id: string;
  readonly name: Name;
  readonly payload: Payload;
};

/**
 * Versioned public wire contract crossing a bounded context or process boundary.
 * Always persisted to the transactional outbox and delivered at-least-once via background workers.
 * Never rename an existing wire name; publish a new version (e.g. `todo.completed.v2`) instead.
 */
export type IntegrationEventDefinition<Name extends string = string, Schema extends z.ZodType = z.ZodType> = {
  readonly kind: "integration";
  readonly name: Name;
  readonly schema: Schema;
  create(
    payload: z.output<Schema>,
    options?: { readonly id?: string; readonly correlationId?: string },
  ): IntegrationEventItem<Name, z.output<Schema>>;
};

export type IntegrationEventItem<Name extends string = string, Payload = unknown> = {
  readonly kind: "integration";
  readonly id: string;
  readonly name: Name;
  readonly payload: Payload;
  readonly correlationId?: string;
};

export type EventPayload<Def> =
  Def extends DomainEventDefinition<any, infer S>
    ? z.output<S>
    : Def extends IntegrationEventDefinition<any, infer S>
      ? z.output<S>
      : never;

export function defineDomainEvent<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): DomainEventDefinition<Name, Schema> {
  return {
    kind: "domain",
    name,
    schema,
    create: (payload, id) => ({
      kind: "domain",
      id: id ?? generateId("event"),
      name,
      payload,
    }),
  };
}

export function defineIntegrationEvent<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
): IntegrationEventDefinition<Name, Schema> {
  return {
    kind: "integration",
    name,
    schema,
    create: (payload, options) => ({
      kind: "integration",
      id: options?.id ?? generateId("event"),
      name,
      payload,
      ...(options?.correlationId === undefined ? {} : { correlationId: options.correlationId }),
    }),
  };
}
