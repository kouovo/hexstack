# Testing

```sh
pnpm test          # Vitest in every package and app
pnpm check-types
pnpm lint
pnpm format:check
pnpm build
```

The default suite needs neither Docker nor network services (it runs on in-process PGlite). Set `TEST_POSTGRES_URL`
to run every database, reader, transaction, readiness, and outbox relay test against a real Postgres instance (each
test file creates and drops an isolated database). [CI](../.github/workflows/ci.yml) runs both PGlite and real
Postgres 17 (`TEST_POSTGRES_URL`) suites, then applies migrations to a fresh Postgres service.

## Test layers

| Layer          | Exercises                                                                     | Doubles                                     | Examples                                                                                                                                           |
| -------------- | ----------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain         | Branded parsers, pure transitions, role permissions                           | none                                        | [todo.test.ts](../packages/todo/src/domain/todo/todo.test.ts), [user.test.ts](../packages/identity/src/domain/user/user.test.ts), [permissions.test.ts](../packages/identity/src/domain/rbac/permissions.test.ts) |
| Application    | Use cases, auth enforcement, event handlers                                   | in-memory store/reader factories, `createFakeTxRunner` | [todo.test.ts](../packages/todo/src/app/todo.test.ts), [auth.test.ts](../packages/identity/src/app/auth.test.ts)                           |
| Adapters       | SQL stores/readers, constraints, rollback, conditional updates, outbox writes | PGlite locally; real Postgres 17 in CI (`TEST_POSTGRES_URL`) | [todo.store.test.ts](../packages/todo/src/adapters/todo.store.test.ts), [user.store.test.ts](../packages/identity/src/adapters/user.store.test.ts) |
| Ports          | Public error projections                                                      | none                                        | [todo](../packages/todo/src/ports/public-errors.test.ts), [identity](../packages/identity/src/ports/public-errors.test.ts)                           |
| Contract       | Every procedure: authentication, RBAC, error mapping; permission catalog      | `createAppRouter()` with in-memory stores   | [router.test.ts](../packages/api-contract/src/router.test.ts)                                                                                      |
| HTTP           | Middleware, cookies, CSRF, REST route, `/health` & `/readyz`, sign-up/in flows | `createApp()` with in-memory stores        | [app.test.ts](../apps/api/src/app.test.ts)                                                                                                          |
| CLI            | Operator commands                                                             | stubbed `CliServices`                       | [user.test.ts](../apps/cli/src/commands/user.test.ts)                                                                                               |
| Infrastructure | Config parsing, readiness probe, pure SQL tx, outbox relay, in-process bus    | PGlite / Postgres 17 `relayOnce()`, stubbed `JobDispatcher` | [packages/common](../packages/common/src)                                                                                               |

## Wiring tests

Because there is no global DI container or `AsyncLocalStorage`, every test creates isolated instances directly:

```ts
const todoStore = createMemoryTodoStore();
const todoReader = createMemoryTodoReader(() => todoStore.rows.values());
const runInTx = createFakeTxRunner();
const todo = createTodoApp({ todoStore, todoReader, runInTx, authPolicy });
```

[`createFakeTxRunner`](../packages/common/src/cqrs/testing/index.ts) reproduces commit/rollback, integration event
recording (`outbox`), and post-commit domain event recording (`published`) in memory, recording `"commit"` /
`"rollback"` in `log`.

## Test database

[`createTestDatabase()`](../packages/common/src/db/testing/test-database.ts) runs against real Postgres when
`TEST_POSTGRES_URL` is set (creating a fresh migrated database per test file and dropping it on `close()`), and falls
back to in-memory PGlite otherwise. Both apply [apps/api/drizzle/postgres](../apps/api/drizzle/postgres), the same
migrations production runs, and expose `{ backend, db, runDbTx, runInTx, exec, query, close }`.

## Not covered by the suite

Redis Lua scripts, BullMQ, and browser cookie behavior. Verify them in an integration or staging environment. There is
no browser end-to-end suite.
