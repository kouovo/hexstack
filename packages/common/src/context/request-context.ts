export interface RequestPrincipal {
  readonly userId: string;
  readonly sessionId: string;
  readonly role: string;
}

/** Explicit per-call context threaded from transport boundaries into use cases. */
export interface CallContext {
  readonly requestId: string;
  /** Rate-limit key for anonymous calls. */
  readonly clientAddress?: string;
  readonly principal?: RequestPrincipal;
}

export function createCallContext(init: CallContext): CallContext {
  return init;
}
