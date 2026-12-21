# Architecture

hexstack is a modular monolith. One deployable API (plus a CLI) serves several bounded contexts that share a
Postgres database and a Redis instance but not code. Packages are cut by bounded context, not by technical layer, and each context is layered internally.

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
| [`@app/common`](../packages/common)             | Shared kernel (DDD primitives, errors) and infrastructure (DB, Redis, queue, RPC, …)   |
| [`@app/identity`](../packages/identity)         | Bounded context: users, sessions, roles and permissions                                |
| [`@app/todo`](../packages/todo)                 | Bounded context: todos (the worked example)                                            |
| [`@app/api-contract`](../packages/api-contract) | The RPC router composed from every context's RPC port, its type, and the typed client  |
| [`apps/api`](../apps/api)                      | HTTP server process: middleware, process composition, scheduled maintenance            |
| [`apps/cli`](../apps/cli)                      | Operator process: migrations and role assignment                                       |
| [`apps/web`](../apps/web)                      | Next.js client; imports router **types** from `@app/api-contract` only                |

Workspace packages export TypeScript source; there is no package build step. tsup bundles the API and the CLI,
and Next.js transpiles `@app/common` and `@app/api-contract` for the web app.

## Layers inside a context

| Directory   | Contains                                                                                                   | Must not contain                                     |
| ----------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `domain/`   | Entities, value objects, specifications, domain events, domain errors, pure policies                       | I/O, DI tokens, framework code                       |
| `app/`      | Command/query handlers, event handlers, service port interfaces and tokens, DTOs, mappers, `app.ts`        | Concrete clients (SQL, Redis, HTTP), transport types |
| `adapters/` | Repositories (interface, record, token and Kysely implementation), Drizzle schema, hashers, rate limiters | Business rules                                       |
| `ports/`    | Inbound adapters: oRPC procedures, Hono handlers, event subscriptions, scheduled jobs, public error maps   | Business rules, SQL                                  |
| `service/`  | The context's [`BoundedContext`](../packages/common/src/service/bounded-context.ts) object                  | Anything else                                        |

The naming follows Wild Workouts: **ports** are the ways into a context (what calls it), **adapters** are the ways
out (what it calls). Outbound port interfaces for services (`PasswordHasher`, `RateLimiter`) belong to `app/`, their
implementations to `adapters/`. A repository is the exception: its interface, record type, DI token and SQL
implementation share one file in `adapters/` (for example
[`adapters/todo.repository.ts`](../packages/todo/src/adapters/todo.repository.ts)), and handlers import the interface
and token from there.

`app/app.ts` lists every use case of the context as handler bindings
([todo](../packages/todo/src/app/app.ts), [identity](../packages/identity/src/app/app.ts)). Ports never call handlers
directly; they dispatch through the mediator, so validation, and therefore behavior, is the same for every entry point.

## Dependency rules

```mermaid
flowchart TD
  subgraph context["packages/&lt;context&gt;"]
    PORTS["ports"] --> APP["app"]
    ADAPTERS["adapters"] --> APP
    APP --> DOMAIN["domain"]
    SERVICE["service"] --> PORTS
    SERVICE --> ADAPTERS
  end
  context --> COMMON["@app/common"]
```

Arrows are imports, not call order.

1. **Contexts do not import each other.** Anything two contexts need to agree on is either in `common`
   (the request principal, the authorization port) or travels as data (event payloads, the principal's role string).
2. **`common` never imports a context.** Context-specific behavior reaches common code through the
   `BoundedContext` interface and DI tokens.
3. **`domain` imports only `@app/common/ddd`, `@app/common/zod`, millstream event definitions, and types from
   `@app/common/auth`.**
4. **`app` imports its own `domain`, common ports** (`@app/common/cqrs`, `events`, `queue`, …) **and
   `di`/`logger`/`zod`**, never common adapters (`@app/common/db`, `queue/bullmq`, …).
   From its own `adapters/`, `app` imports only repository interfaces, record types and tokens; handlers depend on
   `TodoRepository`, never on `KyselyTodoRepository`.
5. **Apps import contexts through their package root** (`@app/todo`, `@app/identity`); a context's `index.ts` is its
   public API. Adapters are not exported.

These rules are enforced by package boundaries and code review; there is no architecture linter.

## The common package

`@app/common` exposes one subpath per concern (`"./*": "./src/*/index.ts"`). Ports and adapters of the same concern
live in separate subpaths, so importing a port never loads its driver.

| Subpath                                                   | Contents                                                                          |
| --------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `ddd`                                                     | `Entity`, `ValueObject`, specifications, state machine, ids, `TaggedError`-based `DomainError` contract |
| `errors`                                                  | Common errors, `PublicErrorMap`, `PublicErrorCatalog`, `HTTP_STATUS`, `projectPublicError` |
| `di`, `env`, `env/client`, `logger`, `zod`                | tsyringe, validated environment, pino logger, Zod                                 |
| `context`                                                 | Request-scoped `AsyncLocalStorage`: request id, client address, principal         |
| `auth`                                                    | `Permissions`, per-context `PermissionDeclaration`, composed `AuthorizationPolicy`, `currentPrincipal()`, `authorize()` |
| `cqrs`                                                    | Mediator, `handle()`, `DomainEventTracker`, `ApplicationTransactionPort`          |
| `events`                                                  | Subscriptions, in-process event bus, outbox workers, pipeline port                |
| `events/millstream`                                       | Outbox relay (`MillstreamDomainEventPipeline`)                                    |
| `queue`, `queue/bullmq`                                   | `JobDispatcher`; BullMQ adapter                                                   |
| `redis`                                                   | Shared ioredis client                                                             |
| `db`, `db/schema`, `db/testing`                           | Kysely, transactions, outbox, migrator; table helpers for schemas; PGlite test DB |
| `rpc`                                                     | `rpcQuery` / `rpcMutation` procedure builders, RPC error mapping, `RpcServer`     |
| `service`                                                 | The `BoundedContext` interface                                                    |
| `bootstrap`                                               | `registerDI()` and its parts                                                      |

`db/schema` only depends on drizzle-orm so that drizzle-kit can load the schemas without the runtime.

## Composition root

A context describes what it contributes to a process:

```ts
export const todoContext: BoundedContext = {
  name: "todo",
  registerAdapters(container) {
    container.registerSingleton(TODO_REPO, KyselyTodoRepository);
  },
  permissions: todoPermissionDeclaration, // domain/todo/permissions.ts
  handlers: TODO_HANDLERS, // app/app.ts
  subscriptions: TODO_SUBSCRIPTIONS, // ports/events.ts
  publicErrors: TODO_PUBLIC_ERRORS, // ports/public-errors.ts
};
```

| Member              | Registered by                 | Purpose                                                                  |
| ------------------- | ----------------------------- | ------------------------------------------------------------------------ |
| `registerAdapters`  | `registerDI` only             | Implementations of the context's outbound ports. Tests bind fakes instead |
| `permissions`       | `registerApplication`         | This context's resources, actions and role grants, composed into one policy |
| `handlers`          | `registerApplication`         | Commands and queries bound to the mediator; each declares its own auth    |
| `subscriptions`     | `registerApplication`         | In-process and outbox event handlers                                     |
| `publicErrors`      | `registerApplication`         | Public projections of the context's errors                               |

Each app lists the contexts it serves ([api](../apps/api/src/contexts.ts), [cli](../apps/cli/src/contexts.ts)) and
calls [`registerDI({ contexts })`](../packages/common/src/bootstrap/register.ts), which runs, in order:

1. `registerInfrastructure()`: Postgres and transactions, outbox, Redis, queue and the outbox relay.
2. `registerAdapters()` of every context.
3. `registerApplication(contexts)`: composes every context's permission declarations into one authorization policy,
   merges the public error catalogs and the event subscriptions (duplicate names fail at startup), builds the
   in-process event bus, and binds every handler to the mediator with the authorization middleware. Handlers are
   resolved immediately, so a missing dependency fails at startup, not on first use.
4. `registerJobs()`: one BullMQ worker per outbox subscription.

Tests that exercise the application layer register fakes for the outbound ports and call `registerApplication()` only
(see [app.test.ts](../apps/api/src/app.test.ts)).

The RPC router is composed separately, in [`@app/api-contract`](../packages/api-contract/src/router.ts), because the web
client needs its type. Adding a context therefore touches three places outside the context itself: `contexts.ts` in
each app and `router.ts` in the contract.

## Request lifecycle

An authenticated `todo.complete` call:

| Step | Code                                                                                         | Responsibility                                                        |
| ---- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1    | [request-context.ts](../apps/api/src/middlewares/request-context.ts)                          | Request id, client address, `AsyncLocalStorage` scope                 |
| 2    | [csrf.ts](../apps/api/src/middlewares/csrf.ts)                                                | Rejects cross-site unsafe requests                                    |
| 3    | [identity ports/http.ts](../packages/identity/src/ports/http.ts)                              | Session cookie → principal (user id, session id, current role)        |
| 4    | [common rpc/procedure.ts](../packages/common/src/rpc/procedure.ts)                            | Requires a signed-in caller unless `public: true` (no permission check) |
| 5    | [todo ports/rpc.ts](../packages/todo/src/ports/rpc.ts)                                        | Dispatches `CompleteTodoCommand` through the mediator                 |
| 6    | [common cqrs/authorization.ts](../packages/common/src/cqrs/authorization.ts)                  | Reads the definition's declared permissions and enforces them         |
| 7    | [complete-todo.command.ts](../packages/todo/src/app/command/complete-todo.command.ts)         | Loads the aggregate, applies the transition, persists in a transaction |
| 8    | [domain-event-tracker.ts](../packages/common/src/cqrs/domain-event-tracker.ts)                | Repository tracks the aggregate; outbox row before commit, broadcast after |
| 9    | [common rpc/errors.ts](../packages/common/src/rpc/errors.ts)                                  | `reportRpcResult` unwraps the use-case `Result`; the middleware maps `Err` through the public error catalog |

Authorization is checked in the application layer by the mediator middleware against the use case's declared
permissions and the [`AuthorizationPolicy`](../packages/common/src/auth/authorization.ts) composed from every
context's declaration. The todo context declares its own resource and role grants without importing identity; a use
case without an auth declaration is denied.

## Design decisions

| Decision                                                          | Consequence                                                                                                                              |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| One package per bounded context, layered inside                   | A feature lives in one package; cross-context imports are visible in `package.json`                                                     |
| One `common` package with subpath exports                         | One manifest holds every infrastructure dependency; subpaths keep ports from loading drivers                                            |
| Mediator and tsyringe DI                                          | Handlers are resolved by token; `app/app.ts` is the explicit use-case list, `service/` the explicit wiring                              |
| Each context types only its own tables                            | `getExecutor<TodoDatabase>()` cannot query another context's tables; one database and one migration history remain                     |
| Contexts declare their own permissions, bootstrap composes policy | No context hardcodes another context's resources; a contract test checks every required permission is declared and granted |
| Public error projections are contributed per context              | Each context's map is exhaustive for its own error union at compile time; the catalog rejects duplicate tags at startup                 |
| Event subscriptions are contributed per context                   | Moving a handler between in-process and outbox delivery is a one-line change in the context's `ports/events.ts`                         |
| Separate read-side readers for queries                            | Query handlers call `TodoReader` / `UserReader`, which select only DTO columns directly; write repositories load and save aggregates      |
| Repository interface and implementation in one file               | One place to read and change a repository; `app/` imports interfaces and tokens from `adapters/`, so the boundary is kept by convention (handlers inject the interface) rather than by file layout |
| Pure mapper functions in `app/`                                   | The stored record shape (`TodoRecord`) is visible to the application layer; the SQL row type is checked against it                      |
| Post-commit in-process events                                     | Best-effort handlers cannot roll back a committed write; required side effects use the outbox                                           |

Limits of the template: CQRS does not mean separate databases, domain events do not mean event sourcing. Authorization
is enforced by the application layer, so every entry point (RPC, REST, CLI, jobs) shares the same rule, but a new
use case must go through the mediator and declare its auth to be callable.
