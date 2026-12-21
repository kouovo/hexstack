# Use cases and events

- [Use cases](#use-cases)
- [Writing a use case](#writing-a-use-case)
- [Domain events vs Integration events](#domain-events-vs-integration-events)
- [Transactions and outbox](#transactions-and-outbox)
- [Concurrency](#concurrency)
- [Subscriptions and runtime](#subscriptions-and-runtime)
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

## Writing a use case

Write use cases follow **Read → Decide → Do**:

1. **Read (Action):** load the current state through the store using the explicit `tx: TxToken`.
2. **Decide (Calculation):** call a pure domain function (`completeTodo(current, deps.now())`) that returns
   `Result<{ todo, events }, DomainError>` without mutating inputs or touching I/O.
3. **Do (Action):** persist the next state with the same `tx`, project any cross-boundary integration events, and return
   `Result.ok({ value: next, domainEvents, integrationEvents })`.

Work that must not run inside a transaction goes before `runInTx` (for example, `makeSignUp` rate-limits and hashes the
password first, then inserts the user and initial session atomically inside `runInTx`).

## Domain events vs Integration events

The template separates internal domain facts from public versioned contracts
([packages/common/src/ddd/events.ts](../packages/common/src/ddd/events.ts)):

| Kind | Defined with | Scope | Delivery | Example |
| --- | --- | --- | --- | --- |
| **Domain Event** | `defineDomainEvent("todo.completed", schema)` | Internal to one bounded context; may evolve freely | In-process after commit, best-effort (`createInProcessDispatcher`) | `TodoCreatedEvent`, `TodoCompletedEvent`, `TodoArchivedEvent`, `UserRoleChangedEvent` |
| **Integration Event** | `defineIntegrationEvent("todo.completed.v1", schema)` | Public versioned wire contract across contexts or external consumers; never renamed | Transactional SQL outbox (`outbox_events`) → Kysely relay → BullMQ worker (at-least-once) | `TodoCompletedIntegrationEvent` (`todo.completed.v1`) |

Domain functions emit only **Domain Events** and never know about wire versioning or outbox tables. At the context's
application/port boundary, a pure projector (`projectTodoIntegrationEvents` in
[packages/todo/src/ports/integration-events.ts](../packages/todo/src/ports/integration-events.ts)) explicitly translates
selected domain events into versioned **Integration Events**, preserving the same `id` for downstream idempotency.

## Transactions and outbox

Database transactions and event plumbing are separated into two composable layers:

- [`createDbTxRunner(db)`](../packages/common/src/db/tx.ts): pure Kysely transaction primitive that opens a
  transaction, mints an opaque `TxToken`, and rolls back on `Result.err` or throw — with zero knowledge of events.
- [`withDomainEvents(runDbTx, events)`](../packages/common/src/events/transactional.ts): composes `runDbTx` with
  transactional outbox insertion and post-commit in-process dispatch:

```ts
const events = createEventRuntime({
  db: infra.db,
  queue: infra.queue,
  domainSubscriptions: [...createIdentityDomainSubscriptions(), ...createTodoDomainSubscriptions()],
  integrationSubscriptions: [...createIdentityIntegrationSubscriptions(), ...createTodoIntegrationSubscriptions({ todoStore })],
  enableWorkers: true,
});
const runInTx = withDomainEvents(createDbTxRunner(infra.db), events);
```

1. Store methods unwrap `TxToken` inside `adapters/` via `unwrapKyselyTx<ContextDatabase>(tx)` — callers outside a
   transaction cannot invoke transactional writes at compile time.
2. When `work(tx)` returns `Result.ok({ value, domainEvents, integrationEvents })`, `withDomainEvents` appends
   `integrationEvents` to `outbox_events` **on the same Kysely transaction** via a single batch `INSERT`.
3. On `Result.err(e)` or any throw (including an outbox write failure), Kysely rolls back all writes and nothing is
   dispatched.
4. After commit succeeds, `withDomainEvents` calls `events.dispatchInProcess(domainEvents)` outside the transaction;
   individual handler failures are logged and isolated so committed writes stand.

## Concurrency

Domain guards are checked against the state that was read. `TodoStore.updateIfStatus(tx, next, expectedStatus)` uses a
conditional `UPDATE`; the losing concurrent writer returns `Err(TodoModifiedConcurrentlyError)` (409) and rolls back.
Concurrent sign-ups with the same email are rejected by the unique index (`EmailAlreadyRegisteredError`, 409).

## Subscriptions and runtime

Each context exports two explicit subscription factories in `ports/events.ts`:

- `createTodoDomainSubscriptions()` → `subscribeDomain(TodoCompletedEvent, "todo.completed.log", handler)`
- `createTodoIntegrationSubscriptions({ todoStore })` → `subscribeIntegration(TodoCompletedIntegrationEvent, "todo.notify-completed", handler)`

[`createEventRuntime`](../packages/common/src/events/runtime.ts) wires both sides in one place:
- Validates unique subscription names at startup.
- Builds [`createInProcessDispatcher`](../packages/common/src/events/in-process.ts) (bounded concurrency, direct
  in-memory dispatch, no background loop, no JSON round-trip, no `close()`).
- When `enableWorkers` is true, registers BullMQ workers ([`registerIntegrationWorkers`](../packages/common/src/events/outbox-workers.ts))
  and creates [`createOutboxRelay`](../packages/common/src/events/outbox-relay.ts).

## Outbox delivery

```mermaid
sequenceDiagram
  participant U as Use-case + withDomainEvents
  participant DB as Postgres (outbox_events)
  participant R as createOutboxRelay
  participant Q as BullMQ
  participant W as Integration Worker

  U->>DB: business write + batch INSERT outbox_events (one transaction)
  R->>DB: SELECT ... FOR UPDATE SKIP LOCKED (batch)
  R->>R: planOutboxBatch(rows, routes) (pure)
  R->>Q: enqueue <subscription>__<eventId> per integration subscription
  R->>DB: DELETE relayed rows, COMMIT
  Q->>W: job { eventId, correlationId, payload }
  W->>W: validate payload with event.schema, call handler(event, meta)
```

- [outbox-store.ts](../packages/common/src/events/outbox-store.ts): batch `INSERT`, `FOR UPDATE SKIP LOCKED` claim,
  and batch `DELETE` directly via Kysely on `outbox_events` (migration `0004_outbox_events.sql`).
- [outbox-plan.ts](../packages/common/src/events/outbox-plan.ts): pure `planOutboxBatch()` maps claimed rows to
  deterministic BullMQ job descriptors (`<subscription>__<eventId>`) and defers unknown events cleanly without throwing.
- [outbox-relay.ts](../packages/common/src/events/outbox-relay.ts): `AbortController`-backed polling loop with
  deterministic `relayOnce()` for PGlite tests; if Redis fails, the transaction rolls back so rows stay for retry.

## Guarantees and limits

- Integration event delivery is at-least-once. A crash after BullMQ enqueue but before outbox `DELETE` commits relays
  the event again; BullMQ deduplicates by job id only while the job is retained (1,000 completed, 5,000 failed).
- There is no ordering guarantee across replicas or retries.
- After relay, jobs live only in Redis. Run Redis with persistence and `maxmemory-policy noeviction`.
- External effects (mail, payments) need their own idempotency key; use `meta.id`.
