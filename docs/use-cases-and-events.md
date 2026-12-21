# Use cases and events

- [Commands and queries](#commands-and-queries)
- [Writing a command handler](#writing-a-command-handler)
- [Transactions](#transactions)
- [Concurrency](#concurrency)
- [Domain events](#domain-events)
- [Subscriptions](#subscriptions)
- [Outbox delivery](#outbox-delivery)
- [Guarantees and limits](#guarantees-and-limits)

## Commands and queries

Use cases are [millstream](https://github.com/kouovo/millstream) request definitions: a name, a Zod schema and a
result type. The definition is also the payload type its handler receives.

```ts
export const createTodoInput = z.object({ title: todoTitleSchema });
export const createTodoCommand = createTodoInput.transform((input) => ({ title: TodoTitle.rehydrate(input.title) }));
export const CreateTodoCommand = defineCommand("todo.create", createTodoCommand, {
  permissions: { todo: ["create"] },
}).returns<Result<TodoDTO, never>>();
export const ListTodosQuery = defineQuery("todo.list", listTodosQuery, {
  permissions: { todo: ["read"] },
}).returns<Result<TodoDTO[], NotFoundError>>();
```

The wire schema (`createTodoInput`) is what an RPC port validates; the command schema transforms the validated input
into domain value objects, so handlers receive parsed types and never re-validate them.

| Rule                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------- |
| A command changes state; a query does not perform business writes                                                 |
| Commands may return a `Result<DTO, ErrorUnion>` (or `Result<DTO, never>` when they cannot fail expectedly)       |
| Handlers implement `RequestHandler<typeof Definition>` and are `@singleton()` DI classes                         |
| Every handler of a context is listed in its `app/app.ts` with `handle(Definition, Handler)`                       |
| Ports call `mediator.execute(Command, input)` / `mediator.query(Query, input)`, never a handler directly          |
| The mediator validates the input against the schema (applying defaults) before the handler runs                   |
| Every definition declares its auth (`{ permissions: … }` or `{ public: true }`); the mediator enforces it before the handler |

The mediator is in-process dispatch (DI token `MEDIATOR`), not a message bus. millstream's `InvalidRequestError` and
`HandlerNotFoundError` are not domain errors and surface as 500; transports validate input before dispatching.

## Writing a command handler

A write handler receives the parsed command payload (value objects, defaults applied), loads the aggregate through a
repository interface, calls a domain method, persists, and returns an explicit `Result` DTO. The entity decides whether a
transition is allowed and returns `Err` when it is not; the handler decides what is persisted together.

```ts
const changed = await transitionTodo(this.todoRepo, this.transaction, command.todoId, (todo) => todo.complete());
return changed.map(toTodoDTO);
```

The shared helper opens a transaction (`ApplicationTransactionPort`) around load → transition → conditional update,
and never touches events. Reference:
[complete-todo.command.ts](../packages/todo/src/app/command/complete-todo.command.ts) and
[transition-todo.ts](../packages/todo/src/app/transition-todo.ts). Work that must not run inside
the transaction goes before `run` (for example, [sign-up](../packages/identity/src/app/command/sign-up.command.ts)
hashes the password first, then inserts the user and the first session atomically).

## Transactions

`ApplicationTransactionPort.run(work, options?)` takes a callback returning `Promise<Result<T, E>>` and opens a
transaction through the [`TransactionManager`](../packages/common/src/db/transaction.ts). An `Err` rolls the transaction
back and is returned to the caller; a thrown exception also rolls back and propagates unchanged. The outermost
transaction carries two hook lists, shared by every nested `run`:

| Hook           | When                                                    | On error                                     |
| -------------- | ------------------------------------------------------- | -------------------------------------------- |
| `beforeCommit` | Inside the transaction, after `work` (hooks may chain)   | Rolls the transaction back                   |
| `afterCommit`  | After the outermost commit, in order; skipped on rollback | Logged and swallowed: the commit stands      |

Domain events ride on these hooks through the [`DomainEventTracker`](../packages/common/src/cqrs/domain-event-tracker.ts):

1. Every repository save method calls `tracker.track(aggregate)`. The first call in a transaction registers one
   `beforeCommit` and one `afterCommit` hook.
2. `beforeCommit`: collects the tracked aggregates' events (recorded up to that moment) and writes those that have
   an outbox subscription to the outbox, in the same transaction.
3. `afterCommit`: publishes every collected event on the in-process bus.

| Property         | Behavior                                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| Rollback         | An `Err` result or any throw rolls back the writes and the outbox rows; nothing is published; an `Err` is returned and a throw propagates |
| Nesting          | A nested `run` joins the outer one (its options are ignored); events go out once, after the outermost commit    |
| Savepoints       | None: an outer `run` that catches an inner `Err` or throw commits the inner writes, and their events with them  |
| No transaction   | Saving an aggregate that has events outside a transaction throws before writing                                  |
| Broadcast errors | Logged; the committed write stands                                                                               |
| Options          | `isolationLevel` (default `read committed`), `statementTimeoutMs`, `heavy` (uses `DB_HEAVY_STATEMENT_TIMEOUT_MS`) |

Repositories and the outbox obtain their executor from the ambient `TransactionManager`, so they cannot commit
independently. A new repository for an aggregate root must inject the tracker (`@injectDomainEventTracker()`) and
call `track` in every method that persists it; a conditional write tracks only when it applied
([`updateIfStatus`](../packages/todo/src/adapters/todo.repository.ts)).

## Concurrency

Domain guards are checked against the state that was read. Two requests can read the same `open` todo, so the
todo repository writes with a conditional update ([`updateIfStatus`](../packages/todo/src/adapters/todo.repository.ts)):
the row changes only if its status is still the one that was read. The losing request returns
`Err(TodoModifiedConcurrentlyError)` (409) and rolls back. Concurrent sign-ups with the same email are rejected by the
unique index (`EmailAlreadyRegisteredError`, 409). There is no generic version column.

## Domain events

Events are millstream definitions with a versioned wire name:

```ts
export const TodoCompletedEvent = defineEvent(
  "todo.completed.v1",
  z.object({ todoId: z.string(), completedAt: z.coerce.date<Date>() }),
);
```

- The wire name is the topic, the outbox row's destination and part of every BullMQ job id. Never rename it; publish a
  new version instead.
- Entities record events with `this.addDomainEvent(Event, payload)`. The event id (message uuid) is fixed at that
  moment and is the same on every transport.
- Payloads are validated when published and again when consumed. They cross every boundary as JSON; the schema
  restores types (`z.coerce.date()` restores `Date`).
- Domain events are internal. Publish a dedicated integration event through a durable adapter if another system must
  consume a fact.

## Subscriptions

Each context declares its subscriptions in `ports/events.ts`:

```ts
export const TODO_SUBSCRIPTIONS = {
  inProcess: [subscribe(TodoCreatedEvent, "todo.created.log", TodoCreatedLogEventHandler) /* … */],
  outbox: [subscribe(TodoCompletedEvent, "todo.notify-completed", NotifyTodoCompletedEventHandler)],
} satisfies EventSubscriptions;
```

A handler implements [`EventHandler<Payload>`](../packages/common/src/events/subscription.ts):
`handle(event, meta)`, where `meta.id` is the event id. `registerApplication` merges the subscriptions of all
contexts; a duplicate name fails at startup.

|            | `inProcess`                                                                              | `outbox`                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| When       | After commit, in the committing process                                                  | After commit, in a BullMQ worker on any replica                                             |
| How        | [In-process bus](../packages/common/src/events/in-process-event-bus.ts): `MemoryPubSub`, all handlers in parallel | Outbox row → relay → one BullMQ job per subscription → [worker](../packages/common/src/events/outbox-workers.ts) |
| Guarantee  | Best effort: a failure is logged and dropped; process death loses it                     | At least once: handlers must be idempotent; BullMQ owns attempts, backoff, failed jobs      |
| Context    | No request context, no transaction                                                       | No request context, no transaction                                                          |
| Use for    | Logging, best-effort broadcasts                                                            | Side effects that must happen                                                               |

Moving a handler from one list to the other changes its delivery. Fan-out is one `subscribe` per handler. Only events
that have at least one outbox subscription are written to the outbox; every event is published in process.

## Outbox delivery

```mermaid
sequenceDiagram
  participant H as Command handler
  participant DB as Postgres
  participant R as Outbox relay
  participant Q as BullMQ
  participant W as Worker

  H->>DB: business write + INSERT millstream_queue_outbox (one transaction)
  R->>DB: claim one row (FOR UPDATE SKIP LOCKED)
  R->>Q: add job <subscription>__<event id> per outbox subscription
  R->>DB: DELETE row, COMMIT
  Q->>W: job { eventId, correlationId, payload }
  W->>W: parse payload with the event schema, call the handler
```

| Component                                                                                        | Behavior                                                                                                               |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| [Outbox writer](../packages/common/src/db/domain-event-outbox.ts)                                 | millstream `EventBus` over a forwarder publisher; writes envelopes to `millstream_queue_outbox` in the ambient transaction |
| [Relay](../packages/common/src/events/millstream/domain-event-pipeline.ts)                        | Runs in every API replica; polls every `OUTBOX_POLL_INTERVAL_MS`; started and stopped by [apps/api/src/index.ts](../apps/api/src/index.ts) |
| Jobs                                                                                             | Queue = subscription name; job id `<name>__<event id>`; `DOMAIN_EVENT_JOB_ATTEMPTS` with exponential `DOMAIN_EVENT_JOB_BACKOFF_MS` |
| [Workers](../packages/common/src/events/outbox-workers.ts)                                         | One per outbox subscription, registered by `registerJobs()`                                                           |
| Unknown events                                                                                   | A row whose event has no outbox subscription in this process (rolling deploy) stays in the outbox and is retried        |
| Redis down                                                                                       | The relay's producer has no offline queue: the enqueue fails, the row stays, and the relay retries after 1 s          |
| Failures                                                                                         | The job handler returns `Result`: a non-retryable `Err(DomainError)` fails the job permanently; a retryable `Err` or thrown exception retries; exhausted jobs stay in the failed set |

Rows exist only until BullMQ accepts the jobs; there is no cleanup job. Renaming an outbox subscription starts a new,
empty queue: drain the old one first.

## Guarantees and limits

- Delivery is at least once. A crash after the BullMQ add but before the outbox commit relays the event again; BullMQ
  deduplicates by job id only while the job is retained (1,000 completed, 5,000 failed).
- There is no ordering guarantee across replicas or retries.
- After relay, jobs live only in Redis. Run Redis with persistence and `maxmemory-policy noeviction`.
- The outbox closes the gap between a commit and a publish; it is not exactly-once. The example consumer is effectively
  once because its write is conditional. External effects (mail, payments) need their own idempotency key; use `meta.id`.
