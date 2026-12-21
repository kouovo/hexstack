/** Retries, backoff and failed-message retention belong to the broker. */
export interface DomainEventPipeline {
  /** Starts consuming; resolves once every handler has subscribed. */
  start(): Promise<void>;
  /** Stops pulling, waits for in-flight messages, then releases connections. */
  close(): Promise<void>;
}
