import type { AnyRequestDefinition } from "@millstream/cqrs/mediator";

import type { InjectionToken } from "../di";
import type { RequestHandler } from "./mediator";

/** One use case: a command/query definition and the handler the mediator dispatches it to. */
export interface HandlerBinding<D extends AnyRequestDefinition = AnyRequestDefinition> {
  readonly definition: D;
  readonly handler: InjectionToken<RequestHandler<D>>;
}

/** Binds a command/query definition to its handler class for {@link BoundedContext.handlers}. */
export function handle<D extends AnyRequestDefinition>(definition: D, handler: InjectionToken<RequestHandler<D>>): HandlerBinding<D> {
  return { definition, handler };
}
