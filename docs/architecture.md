# Architecture

hexstack is a modular monolith written in **Plain TS FP**: immutable domain values, pure transition functions that
return `[nextState, events]` explicitly, `Result<T, E>` for expected failures, closure factories for adapters and use
cases, and explicit composition roots — with no DI container, no mediator, and no `AsyncLocalStorage` request/transaction
globals.

- [Packages](#packages)
- [Layers inside a context](#layers-inside-a-context)
- [Dependency rules](#dependency-rules)
- [The common package](#the-common-package)
- [Composition root](#composition-root)
- [Request lifecycle](#request-lifecycle)
- [Design decisions](#design-decisions)

## Packages

| Package                                       | Role                                                                                   |
| --------------------------------------------- | -------------------------------------------------------------------------------------- |
| [`@app/common`](../packages/common)             | Shared kernel (`DomainError`, state machines, ids, use-case combinators) and infrastructure (DB, Redis, queue, RPC, …) |
| [`@app/identity`](../packages/identity)         | Bounded context: users, sessions, roles and permissions                                |
| [`@app/todo`](../packages/todo)                 | Bounded context: todos (the worked example)                                            |
| [`@app/api-contract`](../packages/api-contract) | `createAppRouter()` factory, `AppRouter` type, and typed oRPC client                   |
| [`apps/api`](../apps/api)                      | HTTP server process: Hono middleware, explicit `runtime.ts` composition, scheduled maintenance |
| [`apps/cli`](../apps/cli)                      | Operator process: migrations and role assignment                                       |
| [`apps/web`](../apps/web)                      | Next.js client; imports router **types** from `@app/api-contract` only                |

Workspace packages export TypeScript source; there is no package build step. tsup bundles the API and the CLI,
and Next.js transpiles `@app/common` and `@app/api-contract` for the web app.

## Layers inside a context

| Directory   | Contains                                                                                                   | Must not contain                                     |
| ----------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `domain/`   | Immutable domain types (discriminated unions), branded parsers, pure transition functions, domain events, domain errors, permission declarations | I/O, framework code, mutable state |
| `app/`      | Outbound port interfaces (`ports.ts`), use-case factories (`use-cases.ts`), `create<Context>App()`, event handler factories, DTOs, pure mappers | Concrete clients (SQL, Redis, HTTP), transport types |
| `adapters/` | Kysely and in-memory store/reader factories, Drizzle schema, Argon2 hasher, Redis rate limiter             | Business rules                                       |
| `ports/`    | Inbound adapter factories: oRPC routers, Hono handlers/middlewares, event subscriptions, scheduled jobs, public error maps | Business rules, SQL                                  |

The naming follows Wild Workouts: **ports** are the ways into a context (what calls it), **adapters** are the ways
out (what it calls). All outbound port interfaces (`TodoStore`, `TodoReader`, `UserStore`, `UserReader`, `SessionStore`,
`PasswordHasher`, `RateLimiter`) live in `app/ports.ts`; their concrete and in-memory factory implementations live in
`adapters/`.

Each context exports a `create<Context>App(deps)` factory ([todo](../packages/todo/src/app/create-todo-app.ts),
[identity](../packages/identity/src/app/create-identity-app.ts)) that composes every use case with `createCommand` /
`createQuery` (attaching input parsing, `withAuth` authorization, and static `.meta` for contract tests). Inbound ports
close over that typed app directly.

## Dependency rules

```mermaid
flowchart TD
  subgraph context["packages/&lt;context&gt;"]
    PORTS["ports"] --> APP["app"]
    ADAPTERS["adapters"] --> APP
    APP --> DOMAIN["domain"]
  end
  context --> COMMON["@app/common"]
```

Arrows are imports, not call order.

1. **Contexts do not import each other.** Shared types (`CallContext`, `AuthorizationPolicy`, `RunInTx`, `TxToken`) live
   in `common`, and cross-context facts travel as data (event payloads, role strings).
2. **`common` never imports a context.** Composition roots in `apps/api` and `apps/cli` assemble contexts directly.
3. **`domain` imports only `@app/common/ddd`, `@app/common/zod`, `better-result`, millstream event definitions, and
   types from `@app/common/auth`.**
4. **`app` imports its own `domain` and common ports** (`@app/common/cqrs`, `auth`, `context`, `events`, `pagination`,
   `logger`, `zod`), never common drivers (`@app/common/db`, `queue/bullmq`, `redis`) and never `adapters/`.
5. **Apps import contexts through their package root** (`@app/todo`, `@app/identity`).

## The common package

`@app/common` exposes one subpath per concern (`"./*": "./src/*/index.ts"`). Ports and drivers of the same concern
live in separate subpaths, so importing a port never loads its driver.

| Subpath                                                   | Contents                                                                          |
| --------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `ddd`                                                     | `DomainError`, `createDomainEvent`, `defineStateMachine`, `generateId`            |
| `errors`                                                  | Common errors, `PublicErrorMap`, `createPublicErrorCatalog`, `HTTP_STATUS`        |
| `env`, `env/client`, `logger`, `zod`                      | Validated environment, pino logger, Zod                                           |
| `context`                                                 | Immutable `CallContext` and `RequestPrincipal` types (`createCallContext`)        |
| `auth`                                                    | `Permissions`, `PermissionDeclaration`, `composeAuthorizationPolicy`, `requirePrincipal`, `authorize` |
| `cqrs`                                                    | `TxToken`, `TxOutcome`, `RunInTx`, `createCommand`, `createQuery`, `withAuth`, `withParse` |
| `cqrs/testing`                                            | `createFakeTxRunner` in-memory transaction double                                 |
| `events`                                                  | Function-based `EventSubscription`, `createInProcessEventBus`, `registerOutboxWorkers` |
| `events/millstream`                                       | Pure `planOutboxDelivery` + `createMillstreamDomainEventPipeline`                 |
| `queue`, `queue/bullmq`                                   | `JobDispatcher`; `createBullMQJobDispatcher`                                      |
| `redis`                                                   | `createRedisClient`, URL option parsing                                           |
| `db`, `db/schema`, `db/testing`                           | Kysely, `createTxRunner` + `unwrapKyselyTx`, `appendOutboxEvents`, migrator; Drizzle table helpers; PGlite test DB |
| `rpc`                                                     | `rpcQuery` / `rpcMutation` with explicit `RpcContext`, `handleRpcErrors`, `createRpcServer` |
| `bootstrap`                                               | `createSharedPolicies` and `createInfrastructure`                                 |

`db/schema` only depends on drizzle-orm so that drizzle-kit can load the schemas without the runtime.

## Composition root

There is no DI container or global registry. Each process wires dependencies explicitly in plain TypeScript:

- [`apps/api/src/runtime.ts`](../apps/api/src/runtime.ts) calls `createInfrastructure()` → `createSharedPolicies()` →
  context store/reader/service factories → `mergeEventSubscriptions()` & `createInProcessEventBus()` → `createTxRunner()`
  → `createTodoApp()` & `createIdentityApp()` → `registerOutboxWorkers()` & `createMillstreamDomainEventPipeline()` →
  `createApp()`, returning `{ app, startBackground, close }`.
- [`apps/cli/src/services.ts`](../apps/cli/src/services.ts) lazily constructs the same graph with `enableWorkers: false`
  on first command use (so `--help` and `db migrate` do not open Redis) and exposes `close()`.
- Tests construct isolated in-memory stores, `createFakeTxRunner()`, and `createTodoApp()` / `createIdentityApp()` /
  `createApp()` directly — zero global state, safe for concurrent tests.

Adding a context touches the composition roots (`apps/api/src/runtime.ts`, `apps/cli/src/services.ts` if needed by CLI)
and [`packages/api-contract/src/router.ts`](../packages/api-contract/src/router.ts).

## Request lifecycle

An authenticated `todo.complete` call:

| Step | Code                                                                                         | Responsibility                                                        |
| ---- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1    | [request-context.ts](../apps/api/src/middlewares/request-context.ts)                          | Attaches immutable `CallContext` (`requestId`, `clientAddress`) to Hono context |
| 2    | [csrf.ts](../apps/api/src/middlewares/csrf.ts)                                                | Rejects cross-site unsafe requests                                    |
| 3    | [identity ports/http.ts](../packages/identity/src/ports/http.ts)                              | Validates session cookie and attaches `principal` to `CallContext`    |
| 4    | [common rpc/procedure.ts](../packages/common/src/rpc/procedure.ts)                            | Checks `requirePrincipal(context.callContext)` unless `public: true`  |
| 5    | [todo ports/rpc.ts](../packages/todo/src/ports/rpc.ts)                                        | Calls `app.complete(context.callContext, input)` directly             |
| 6    | [common cqrs/use-case.ts](../packages/common/src/cqrs/use-case.ts)                            | `withAuth` checks declared permissions; `withParse` builds domain types |
| 7    | [todo app/use-cases.ts](../packages/todo/src/app/use-cases.ts)                                | Read (`findById`) → Decide (`completeTodo`) → Do (`updateIfStatus`), returning `{ value, events }` |
| 8    | [common db/tx-runner.ts](../packages/common/src/db/tx-runner.ts)                              | Writes durable events to outbox before commit; broadcasts all events after commit |
| 9    | [common rpc/errors.ts](../packages/common/src/rpc/errors.ts)                                  | `reportRpcResult` unwraps `Result`; `handleRpcErrors` projects `Err` through `context.publicErrors` |

## Design decisions

| Decision                                                          | Consequence                                                                                                                              |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Immutable domain data + pure transition functions                 | Illegal states are unrepresentable (`OpenTodo` has no `completedAt`); time and IDs are explicit inputs; events are return values, not hidden mutable arrays |
| Explicit `TxToken` + `RunInTx` instead of `AsyncLocalStorage`     | Transactional writes require a `TxToken` at compile time; `DomainEventTracker` and `WeakMap` commit hooks are replaced by one ~50-line `createTxRunner` |
| Explicit composition roots instead of DI container / Mediator     | Wiring order is compiler-checked; no `reflect-metadata`, no Symbol tokens, no runtime `HandlerNotFoundError`, and trivial test isolation |
| Explicit `CallContext` threaded from HTTP/CLI into use cases      | `withAuth` and `requirePrincipal` are pure functions; authorization failures return `Result.err(...)` instead of throwing                 |
| One package per bounded context, layered inside                   | A feature lives in one package; cross-context imports are visible in `package.json`                                                     |
| Separate read-side readers for queries                            | Queries call `TodoReader` / `UserReader`, selecting only DTO columns with keyset cursor pagination                                       |
| Pure relay planning (`planOutboxDelivery`)                        | Routing, deterministic job IDs, and unknown-event deferral are unit-testable without Postgres or Redis                                   |
| Post-commit in-process events                                     | Best-effort handlers cannot roll back a committed write; required side effects use the outbox                                           |

Limits of the template: CQRS does not mean separate databases, domain events do not mean event sourcing. Authorization
is enforced inside every use case returned by `createCommand` / `createQuery`, so RPC, REST, and CLI share the exact
same policy.
