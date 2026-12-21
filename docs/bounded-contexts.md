# Bounded contexts

- [todo](#todo)
- [identity](#identity)
- [Adding a bounded context](#adding-a-bounded-context)

## todo

Package: [`@app/todo`](../packages/todo). A shared todo list. It is the reference implementation of every mechanism
in the template; copy what a new context needs and delete the rest.

### Model

[`Todo`](../packages/todo/src/domain/todo/todo.ts) is an immutable discriminated union (`OpenTodo | CompletedTodo | ArchivedTodo`):
open todos cannot carry completion timestamps. Branded value types and parsers live in
[`todo-id.ts`](../packages/todo/src/domain/todo/todo-id.ts),
[`todo-title.ts`](../packages/todo/src/domain/todo/todo-title.ts) (1–200 characters, trimmed), and
[`todo-status.ts`](../packages/todo/src/domain/todo/todo-status.ts), which owns the state machine:

```mermaid
stateDiagram-v2
  [*] --> open
  open --> completed: complete
  open --> archived: archive
  completed --> archived: archive
```

Pure functions `createTodo`, `completeTodo`, and `archiveTodo` return `{ todo, events }` (or `Result.err(TodoTransitionNotAllowedError)`).

### Use cases

Composed by [`createTodoApp`](../packages/todo/src/app/create-todo-app.ts) from
[`use-cases.ts`](../packages/todo/src/app/use-cases.ts):

| Method     | Name            | Permission      |
| ---------- | --------------- | --------------- |
| `create`   | `todo.create`   | `todo:create`   |
| `complete` | `todo.complete` | `todo:complete` |
| `archive`  | `todo.archive`  | `todo:archive`  |
| `list`     | `todo.list`     | `todo:read`     |

Commands return [`TodoDTO`](../packages/todo/src/app/todo.dto.ts); `list` returns a
[`TodoPage`](../packages/todo/src/app/todo.dto.ts) (`{ todos, nextCursor }`, newest first by `(created_at, id)`) via
`TodoReader` with keyset pagination.

### Events

| Event                           | Kind        | Wire / event name   | Subscriptions                                    |
| ------------------------------- | ----------- | ------------------- | ------------------------------------------------ |
| `TodoCreatedEvent`              | domain      | `todo.created`      | in-process: `todo.created.log`                   |
| `TodoCompletedEvent`            | domain      | `todo.completed`    | in-process: `todo.completed.log`                 |
| `TodoArchivedEvent`             | domain      | `todo.archived`     | in-process: `todo.archived.log`                  |
| `TodoCompletedIntegrationEvent` | integration | `todo.completed.v1` | outbox → BullMQ: `todo.notify-completed`         |

Internal domain events are translated to versioned integration events by `projectTodoIntegrationEvents` in
[ports/integration-events.ts](../packages/todo/src/ports/integration-events.ts). Subscriptions are created by
`createTodoDomainSubscriptions` and `createTodoIntegrationSubscriptions` in [ports/events.ts](../packages/todo/src/ports/events.ts).

### Ports and adapters

| Kind     | File                                                                | Contents                                                |
| -------- | ------------------------------------------------------------------- | ------------------------------------------------------- |
| Inbound  | [ports/rpc.ts](../packages/todo/src/ports/rpc.ts)                   | `createTodoRouter(app)`: `create`, `complete`, `archive`, `list` |
| Inbound  | [ports/http.ts](../packages/todo/src/ports/http.ts)                 | `createListTodosHttpHandler`: REST handler for `GET /todos` |
| Inbound  | [ports/events.ts](../packages/todo/src/ports/events.ts)             | `createTodoDomainSubscriptions`, `createTodoIntegrationSubscriptions` |
| Inbound  | [ports/integration-events.ts](../packages/todo/src/ports/integration-events.ts) | `TodoCompletedIntegrationEvent`, `projectTodoIntegrationEvents` |
| Inbound  | [ports/public-errors.ts](../packages/todo/src/ports/public-errors.ts) | `TODO_PUBLIC_ERRORS`                                  |
| Outbound | [app/ports.ts](../packages/todo/src/app/ports.ts)                   | `TodoStore`, `TodoReader`                               |
| Adapter  | [adapters/todo.store.ts](../packages/todo/src/adapters/todo.store.ts) | `createKyselyTodoStore`, `createMemoryTodoStore`      |
| Adapter  | [adapters/todo.reader.ts](../packages/todo/src/adapters/todo.reader.ts) | `createKyselyTodoReader`, `createMemoryTodoReader`  |
| Adapter  | [adapters/todo.schema.ts](../packages/todo/src/adapters/todo.schema.ts) | Drizzle table `app_todo`                            |

## identity

Package: [`@app/identity`](../packages/identity). Accounts, password authentication, server-side sessions, and RBAC.
See [auth.md](auth.md) for the security properties.

### Model

| Type                                                                       | Pure operations                                           |
| -------------------------------------------------------------------------- | --------------------------------------------------------- |
| [`User`](../packages/identity/src/domain/user/user.ts)                     | `signUpUser`, `changeUserRole`, `changeUserPasswordHash`  |
| [`Session`](../packages/identity/src/domain/session/session.ts)            | `startSession`, `isSessionExpired`, `refreshSessionIfDue` |

Branded parsers and sealed values: `UserId`, `UserEmail` (trimmed, lowercased), `UserRole`, `Password` (redacted
Symbol-keyed secret with `revealPassword`), `PasswordHash` (redacted with `revealPasswordHash`), `SessionId`. The RBAC
catalog and role table are in [domain/rbac/permissions.ts](../packages/identity/src/domain/rbac/permissions.ts).

### Use cases

Composed by [`createIdentityApp`](../packages/identity/src/app/create-identity-app.ts) from
[`use-cases.ts`](../packages/identity/src/app/use-cases.ts):

| Method           | Name                | Access            |
| ---------------- | ------------------- | ----------------- |
| `signUp`         | `auth.sign-up`      | public            |
| `signIn`         | `auth.sign-in`      | public            |
| `signOut`        | `auth.sign-out`     | signed in         |
| `signOutAll`     | `auth.sign-out-all` | signed in         |
| `getCurrentUser` | `auth.current-user` | signed in (`me` handles anonymous) |
| `listUsers`      | `user.list`         | `user:list`       |
| `assignRole`     | `user.assign-role`  | `user:assignRole` |

[`createSessionService`](../packages/identity/src/app/session.service.ts) returns `{ start, validate, revoke, revokeAll, deleteExpired }`.

### Ports and adapters

| Kind     | File                                                                               | Contents                                                      |
| -------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Inbound  | [ports/auth.rpc.ts](../packages/identity/src/ports/auth.rpc.ts)                    | `createAuthRouter(app)`: `signUp`, `signIn`, `signOut`, `signOutAll`, `me` |
| Inbound  | [ports/user.rpc.ts](../packages/identity/src/ports/user.rpc.ts)                    | `createUserRouter(app)`: `list`, `assignRole`                 |
| Inbound  | [ports/http.ts](../packages/identity/src/ports/http.ts)                            | `createAuthenticateMiddleware`: cookie → `CallContext.principal` |
| Inbound  | [ports/session-cookie.ts](../packages/identity/src/ports/session-cookie.ts)        | Cookie name, parsing and serialization                        |
| Inbound  | [ports/jobs.ts](../packages/identity/src/ports/jobs.ts)                            | `scheduleSessionCleanup()`: hourly BullMQ repeatable job      |
| Inbound  | [ports/events.ts](../packages/identity/src/ports/events.ts)                        | `createIdentityDomainSubscriptions`, `createIdentityIntegrationSubscriptions` |
| Inbound  | [ports/public-errors.ts](../packages/identity/src/ports/public-errors.ts)          | `IDENTITY_PUBLIC_ERRORS`                                      |
| Outbound | [app/ports.ts](../packages/identity/src/app/ports.ts)                              | `UserStore`, `UserReader`, `SessionStore`, `PasswordHasher` |
| Adapter  | [adapters/](../packages/identity/src/adapters)                                     | Kysely & in-memory stores/readers, `createArgon2PasswordHasher`, Drizzle tables |

## Adding a bounded context

1. **Package.** Create `packages/invoice` modeled on `packages/todo`, renamed to `@app/invoice`, then run `pnpm install`.
2. **Domain** (`src/domain/invoice/`). Immutable types, branded parsers, pure transition functions returning `{ entity, events }`, errors, permission declaration, `defineDomainEvent("invoice.<fact>", schema)` for internal facts and `defineIntegrationEvent("invoice.<fact>.v1", schema)` for the versioned wire contract.
3. **Application** (`src/app/`). Outbound port types in `ports.ts`, DTOs, pure mappers, use-case factories in `use-cases.ts`, and `createInvoiceApp(deps)` wiring `createCommand` / `createQuery` with declared auth.
4. **Adapters** (`src/adapters/`). Drizzle schema (`pgTable`), `InvoiceDatabase`, and Kysely + in-memory store/reader factories.
5. **Ports** (`src/ports/`). `createInvoiceRouter(app)`, `createInvoiceDomainSubscriptions()`, `createInvoiceIntegrationSubscriptions(deps)`, and `INVOICE_PUBLIC_ERRORS`.
6. **Composition.** Wire the context in [`apps/api/src/runtime.ts`](../apps/api/src/runtime.ts) (and [`apps/cli/src/services.ts`](../apps/cli/src/services.ts) if CLI uses it) and mount its router in [`packages/api-contract/src/router.ts`](../packages/api-contract/src/router.ts).
7. **Migration.** Run `pnpm db:generate --name add_invoice`; drizzle-kit picks up every `packages/*/src/adapters/*.schema.ts`.
8. **Client.** The web app gets `orpc.invoice.*` automatically from `AppRouter`; no code generation.
