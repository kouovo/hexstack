import { AsyncLocalStorage } from "node:async_hooks";

import { singleton } from "../di";

export interface RequestPrincipal {
  userId: string;
  sessionId: string;
  role: string;
}

export interface RequestContextState {
  requestId: string;
  /** Rate-limit key for anonymous calls. */
  clientAddress?: string;
  principal?: RequestPrincipal;
}

export const requestContextStorage = new AsyncLocalStorage<RequestContextState>();

/** Reads the request-scoped context installed by the HTTP middleware; undefined outside a request. */
@singleton()
export class RequestContext {
  getRequestId(): string | undefined {
    return requestContextStorage.getStore()?.requestId;
  }

  getPrincipal(): RequestPrincipal | undefined {
    return requestContextStorage.getStore()?.principal;
  }

  getClientAddress(): string | undefined {
    return requestContextStorage.getStore()?.clientAddress;
  }
}
