# hexstack

A TypeScript modular monolith template written in Plain TS FP (immutable domain data, pure functions, `Result` error
values, explicit dependencies and closure factories — no DI container, no mediator, no `AsyncLocalStorage`):
Domain-Driven Design, hexagonal architecture (ports and adapters), CQRS use cases, a transactional outbox, and cookie
sessions with RBAC.

Postgres holds application data and the outbox; Redis carries BullMQ jobs and login/sign-up rate limiting.
The repository is organized as one package per bounded context, each split into `domain`, `app`, `adapters`, and `ports`,
plus a `common` package for shared infrastructure. It ships two contexts: **todo**, a small worked example, and **identity**
(accounts, sessions, roles), which most applications reuse as is.

## Contents

- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Commands](#commands)
- [Repository layout](#repository-layout)
- [Architecture at a glance](#architecture-at-a-glance)
- [Scope](#scope)
- [Documentation](#documentation)

## Requirements

| Tool   | Version                                               |
| ------ | ----------------------------------------------------- |
| Node   | ≥ 24.7 (`node:crypto.argon2`)                         |
| pnpm   | 12 (pinned in [mise.toml](mise.toml))                 |
| Docker | Any recent version, for local Postgres and Redis |

## Quick start

```sh
pnpm install
cp .env.example .env   # first setup only
pnpm dev
```

`pnpm dev` starts Postgres (host port 6889) and Redis (6888), waits up to 120 s for their health checks, applies
pending migrations, then runs the API and the web app. If infrastructure or migrations fail, neither server starts.

| Service | URL                                                                   |
| ------- | --------------------------------------------------------------------- |
| API     | http://localhost:3001 (`/health`, `/rpc/*`, REST example `GET /todos`) |
| Web     | http://localhost:3000                                                 |

New accounts are **members**. Promote the first administrator from an operator shell:

```sh
pnpm cli user role you@example.com admin
```

There are no seed accounts, first-user promotion or public admin bootstrap endpoints. `Ctrl+C` stops the servers;
`pnpm infra:down` stops the infrastructure.

## Commands

| Command                                       | Purpose                                                                           |
| --------------------------------------------- | --------------------------------------------------------------------------------- |
| `pnpm dev`                                    | Start infrastructure, migrate, run API and web                                    |
| `pnpm dev:api` / `pnpm dev:web`               | Run one app against infrastructure that is already running and migrated           |
| `pnpm build`                                  | Bundle API and CLI (tsup), build the web app (Next.js)                            |
| `pnpm test`                                   | Run Vitest; SQL tests use the real migrations on PGlite, no Docker needed         |
| `pnpm check-types`                            | Type-check every package and app                                                  |
| `pnpm lint` / `pnpm format:check`             | oxlint / oxfmt checks (`pnpm lint:fix`, `pnpm format` to fix)                     |
| `pnpm db:generate --name <change>`            | Generate a migration from the Drizzle schemas of all contexts                     |
| `pnpm db:migrate`                             | Apply pending migrations under a Postgres advisory lock                           |
| `pnpm db:studio`                              | Open Drizzle Studio against the configured database                               |
| `pnpm cli <command>`                          | Operator CLI: `db migrate`, `user role`                                           |
| `pnpm infra:up` / `pnpm infra:down`           | Start (and wait for) / stop local Postgres and Redis                              |

## Repository layout

```text
apps/
  api/                 Hono server: middleware, explicit composition root (runtime.ts), migrations (drizzle/postgres)
  cli/                 Operator CLI (clipanion) with lazy explicit composition (services.ts)
  web/                 Next.js App Router client
packages/
  common/              Shared kernel and infrastructure, one subpath per concern (@app/common/<concern>)
  identity/            Bounded context: users, sessions, roles and permissions
  todo/                Bounded context: the worked example
  api-contract/        The composed RPC router factory, its type, and the typed client
  typescript-config/   Shared tsconfig presets
deployment/            Docker Compose for local infrastructure, container images
docs/                  Reference documentation
```

Every bounded context has the same layout:

```text
packages/<context>/src/
  domain/      Immutable domain types, branded parsers, pure transition functions, domain events, domain errors
  app/         Outbound port types, use-case factories, event handler factories, DTOs, pure mappers, create<Context>App()
  adapters/    Implementations of the outbound ports: Kysely & in-memory store/reader factories, Drizzle schema, external clients
  ports/       Inbound adapter factories: RPC router, HTTP handlers, event subscriptions, jobs, public error projections
  index.ts     The package's public API
```

## Architecture at a glance

```mermaid
flowchart TD
  API["apps/api, apps/cli"] --> CONTRACT["api-contract"]
  API --> TODO["todo"]
  API --> IDENTITY["identity"]
  CONTRACT --> TODO
  CONTRACT --> IDENTITY
  WEB["apps/web"] -. "types only" .-> CONTRACT
  TODO --> COMMON["common"]
  IDENTITY --> COMMON
```

- Bounded contexts never import each other. What they share (`CallContext`, authorization policy, `RunInTx`, error
  catalogs, and event plumbing) lives in `common`.
- Inside a context, `domain` depends on nothing but `common/ddd`, `better-result`, Zod, and millstream event definitions;
  `app` depends on `domain` and on port types it declares; `adapters` and `ports` depend on `app`.
- `common` never imports a context. Each app's composition root (`apps/api/src/runtime.ts`, `apps/cli/src/services.ts`)
  wires infrastructure, adapters, applications, and ports directly with plain functions — no DI container or runtime lookup.

See [docs/architecture.md](docs/architecture.md) for the full description.

## Scope

The template keeps one default path so a new project starts with a small surface:

- Postgres stores application data, migrations and the outbox; Redis carries BullMQ jobs and login/sign-up rate-limit buckets.
- Contexts ship with Plain TS FP DDD layering, explicit `CallContext` and `TxToken`, CQRS use-case functions, a transactional outbox, cookie sessions, RBAC and public error projections.
- The web client uses the typed RPC client; the CLI covers migrations and role assignment.

Deliberately not included: cache, distributed locks, object storage (local or MinIO), and OpenTelemetry export. Add them
as separate adapters or examples when a project needs them.

## Documentation

| Document                                             | Contents                                                                          |
| ---------------------------------------------------- | --------------------------------------------------------------------------------- |
| [Architecture](docs/architecture.md)                 | Packages, layers, dependency rules, composition root, design decisions           |
| [Bounded contexts](docs/bounded-contexts.md)         | Reference for `todo` and `identity`; how to add a context                         |
| [Use cases and events](docs/use-cases-and-events.md) | Use-case functions, explicit transactions, concurrency, in-process and outbox delivery |
| [Errors](docs/errors.md)                             | Error model, public projections, HTTP/RPC/BullMQ behavior                         |
| [Persistence](docs/persistence.md)                   | Drizzle schemas, Kysely stores/readers, mappers, migrations, poolers              |
| [API](docs/api.md)                                   | RPC and REST surface, authentication of requests, web client                      |
| [Authentication and authorization](docs/auth.md)     | Passwords, sessions, RBAC, rate limiting, deployment rules                        |
| [Infrastructure](docs/infrastructure.md)             | Queues and scheduling, logging                                                    |
| [Configuration](docs/configuration.md)               | Environment variables; renaming the template for a new project                    |
| [Testing](docs/testing.md)                           | Test layers, test database, CI                                                    |
| [Deployment](deployment/README.md)                   | Container images, releases, runtime configuration                                 |

## License

[MIT](LICENSE)
