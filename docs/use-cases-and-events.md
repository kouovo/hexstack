# Use cases and events

- [Use cases](#use-cases)
- [Writing a use case](#writing-a-use-case)
- [Transactions and outbox](#transactions-and-outbox)
- [Concurrency](#concurrency)
- [Domain events](#domain-events)
- [Subscriptions](#subscriptions)
- [Outbox delivery](#outbox-delivery)
- [Guarantees and limits](#guarantees-and-limits)

## Use cases

Use cases are plain async functions built with [`createCommand` / `createQuery`](../packages/common/src/cqrs/use-case.ts):
every use case carries a name, an auth declaration (`{ permissions }` or `{ public: true }`), an optional Zod schema
transforming raw inputs into branded domain values, and a handler returning `Promise<Result<T, E>>`.

```ts
const complete = createCommand({
  name: "todo.complete",
  auth: { permissions: { todo: ["complete"] } },
  policy: deps.authPolicy,
  schema: completeTodoSchema,
  handler: (_ctx, input) => makeCompleteTodo(commandDeps)(input),
});
```

- `withAuth` enforces the declared permissions before input parsing or business logic and returns
  `Result.err(UnauthorizedError | ForbiddenError)` as a typed value.
- `withParse` validates and transforms input with Zod and returns `Result.err(InvalidInputError)` on malformed input.
- Each use case exposes `.meta = { name, kind, auth }` so the contract test verifies every use case across contexts.
- Ports close over the typed app returned by `createTodoApp` / `createIdentityApp` directly — no mediator or DI lookup.

## Writing a use case

Write use cases follow **Read → Decide → Do**:

1. **Read (Action):** load the current state through the store using the explicit `tx: TxToken`.
2. **Decide (Calculation):** call a pure domain function (`completeTodo(current, deps.now())`) that returns
   `Result<{ todo, events }, DomainError>` without mutating inputs or touching I/O.
3. **Do (Action):** persist the next state with the same `tx` and return `Result.ok({ value: next, events })`.

Work that must not run inside a transaction goes before `runInTx` (for example, `makeSignUp` in
[packages/identity/src/app/use-cases.ts](../packages/identity/src/app/use-cases.ts) rate-limits and hashes the password
first, then inserts the user and initial session atomically inside `runInTx`).

## Transactions and outbox

[`createTxRunner`](../packages/common/src/db/tx-runner.ts) implements [`RunInTx`](../packages/common/src/cqrs/tx.ts):

```ts
const changed = await deps.runInTx<Todo, ChangeTodoStatusError>(async (tx) => {
  const current = await deps.todoStore.findById(tx, todoId);
  if (!current) return Result.err(new TodoNotFoundError({ todoId }));

  const decided = completeTodo(current, deps.now());
  if (Result.isError(decided)) return Result.err(decided.error);

  const updated = await deps.todoStore.updateIfStatus(tx, decided.value.todo, current.status);
  if (!updated) return Result.err(new TodoModifiedConcurrentlyError({ todoId, expectedStatus: current.status }));

  return Result.ok({ value: decided.value.todo, events: decided.value.events });
});
```

1. `runInTx` opens a Kysely transaction and mints an opaque `TxToken` passed explicitly to `work(tx)`.
2. Store methods unwrap the token inside `adapters/` via `unwrapKyselyTx<ContextDatabase>(tx)` — callers outside a
   transaction cannot call transactional write methods at compile time.
3. If `work` returns `Result.ok({ value, events })`, `createTxRunner` filters `events` against `durableEventNames` and
   appends them to `millstream_queue_outbox` **on the same Kysely transaction** before commit.
4. If `work` returns `Result.err(e)` or throws (including an outbox write failure), Kysely rolls back all writes and
   nothing is broadcast; `Result.err(e)` is returned unchanged, throws propagate unchanged.
5. After commit succeeds, `createTxRunner` calls `publishInProcess(events)` outside the transaction. Failures are logged
   and swallowed so committed writes stand.

## Concurrency

Domain guards are checked against the state that was read. Two requests can read the same `open` todo, so `TodoStore`
writes with a conditional update (`updateIfStatus(tx, next, expectedStatus)`): the row changes only if its stored status
still matches. The losing request returns `Err(TodoModifiedConcurrentlyError)` (409) and rolls back. Concurrent sign-ups
with the same email are rejected by the unique index (`EmailAlreadyRegisteredError`, 409). There is no generic version
column.

## Domain events

Events are millstream definitions with a versioned wire name:

```ts
export const TodoCompletedEvent = defineEvent(
  "todo.completed.v1",
  z.object({ todoId: z.string(), completedAt: z.coerce.date<Date>() }),
);
```

- The wire name is the topic, the outbox row's destination, and part of every BullMQ job id. Never rename it; publish a
  new version instead.
- Pure domain functions construct events with `createDomainEvent(Event, payload)`. The event id (message uuid) is fixed
  at creation time and stays identical across every transport.
- Payloads are validated when published and again when consumed; schemas restore types (`z.coerce.date()`).

## Subscriptions

Each context exports a factory in `ports/events.ts` returning function-based `EventSubscriptions`:

```ts
export function createTodoSubscriptions(deps: TodoSubscriptionDeps): EventSubscriptions {
  return {
    inProcess: [
      subscribe(TodoCreatedEvent, "todo.created.log", createTodoCreatedLogHandler()),
      subscribe(TodoCompletedEvent, "todo.completed.log", createTodoCompletedLogHandler()),
      subscribe(TodoArchivedEvent, "todo.archived.log", createTodoArchivedLogHandler()),
    ],
    outbox: [subscribe(TodoCompletedEvent, "todo.notify-completed", createNotifyTodoCompletedHandler(deps.todoStore))],
  };
}
```

A handler is a plain function `(event, meta) => Promise<void> | void`, where `meta.id` is the event id.
`mergeEventSubscriptions` rejects duplicate names at startup.

|            | `inProcess`                                                                              | `outbox`                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| When       | After commit, in the committing process                                                  | After commit, in a BullMQ worker on any replica                                             |
| How        | [In-process bus](../packages/common/src/events/in-process-event-bus.ts): `MemoryPubSub`, all handlers in parallel | Outbox row → relay → one BullMQ job per subscription → [worker](../packages/common/src/events/outbox-workers.ts) |
| Guarantee  | Best effort: a failure is logged and dropped; process death loses it                     | At least once: handlers must be idempotent; BullMQ owns attempts, backoff, failed jobs      |
| Context    | No request context, no transaction                                                       | No request context, no transaction                                                          |
| Use for    | Logging, best-effort broadcasts                                                          | Side effects that must happen                                                               |

## Outbox delivery

```mermaid
sequenceDiagram
  participant H as Use-case + TxRunner
  participant DB as Postgres
  participant R as Outbox relay
  participant Q as BullMQ
  participant W as Worker

  H->>DB: business write + INSERT millstream_queue_outbox (one transaction)
  R->>DB: claim one row (FOR UPDATE SKIP LOCKED)
  R->>R: planOutboxDelivery(topic, messages, routes)
  R->>Q: add job <subscription>__<event id> per outbox subscription
  R->>DB: DELETE row, COMMIT
  Q->>W: job { eventId, correlationId, payload }
  W->>W: parse payload with the event schema, call handler(event, meta)
```

- [Outbox writer](../packages/common/src/db/millstream.ts): `appendOutboxEvents(tx, events)` writes envelopes directly on
  the active Kysely transaction.
- [Relay planning](../packages/common/src/events/millstream/relay-plan.ts): pure `planOutboxDelivery()` maps topics and
  messages to deterministic job descriptors (`<name>__<eventId>`) or flags unknown events for deferral.
- [Relay shell](../packages/common/src/events/millstream/domain-event-pipeline.ts): `createMillstreamDomainEventPipeline`
  runs in every API replica, polls every `OUTBOX_POLL_INTERVAL_MS`, keeps unknown events in the outbox during rolling
  deploys, and retries after 1 s when Redis is down.
- [Workers](../packages/common/src/events/outbox-workers.ts): `registerOutboxWorkers` registers one BullMQ worker per
  outbox subscription.

## Guarantees and limits

- Delivery is at least once. A crash after the BullMQ add but before the outbox commit relays the event again; BullMQ
  deduplicates by job id only while the job is retained (1,000 completed, 5,000 failed).
- There is no ordering guarantee across replicas or retries.
- After relay, jobs live only in Redis. Run Redis with persistence and `maxmemory-policy noeviction`.
- External effects (mail, payments) need their own idempotency key; use `meta.id`.
