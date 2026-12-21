# Testing

```sh
pnpm test          # Vitest in every package and app
pnpm check-types
pnpm lint
pnpm format:check
pnpm build
```

The default suite needs neither Docker nor network services. [CI](../.github/workflows/ci.yml) runs the commands
above with a frozen lockfile and then applies the migrations to a fresh Postgres service.

## Test layers

| Layer          | Exercises                                                                     | Doubles                                     | Examples                                                                                                                                           |
| -------------- | ----------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain         | Branded parsers, pure transitions, role permissions                           | none                                        | [todo.test.ts](../packages/todo/src/domain/todo/todo.test.ts), [user.test.ts](../packages/identity/src/domain/user/user.test.ts), [permissions.test.ts](../packages/identity/src/domain/rbac/permissions.test.ts) |
| Application    | Use cases, auth enforcement, event handlers                                   | in-memory store/reader factories, `createFakeTxRunner` | [todo.test.ts](../packages/todo/src/app/todo.test.ts), [auth.test.ts](../packages/identity/src/app/auth.test.ts)                           |
| Adapters       | SQL stores/readers, constraints, rollback, conditional updates, outbox writes | PGlite with the production migrations       | [todo.store.test.ts](../packages/todo/src/adapters/todo.store.test.ts), [user.store.test.ts](../packages/identity/src/adapters/user.store.test.ts) |
| Ports          | Public error projections                                                      | none                                        | [todo](../packages/todo/src/ports/public-errors.test.ts), [identity](../packages/identity/src/ports/public-errors.test.ts)                           |
| Contract       | Every procedure: authentication, RBAC, error mapping; permission catalog      | `createAppRouter()` with in-memory stores   | [router.test.ts](../packages/api-contract/src/router.test.ts)                                                                                      |
| HTTP           | Middleware, cookies, CSRF, REST route, sign-up/sign-in flows                  | `createApp()` with in-memory stores         | [app.test.ts](../apps/api/src/app.test.ts)                                                                                                          |
| CLI            | Operator commands                                                             | stubbed `CliServices`                       | [user.test.ts](../apps/cli/src/commands/user.test.ts)                                                                                               |
| Infrastructure | Use-case combinators, pure SQL tx, outbox relay (PGlite), in-process dispatcher | PGlite `relayOnce()`, stubbed `JobDispatcher` | [packages/common](../packages/common/src)                                                                                                           |

## Wiring tests

Because there is no global DI container or `AsyncLocalStorage`, every test creates isolated instances directly:

```ts
const todoStore = createMemoryTodoStore();
const todoReader = createMemoryTodoReader(() => todoStore.rows.values());
const runInTx = createFakeTxRunner({ durableEventNames: new Set(TODO_OUTBOX_EVENTS) });
const todo = createTodoApp({ todoStore, todoReader, runInTx, authPolicy });
```

[`createFakeTxRunner`](../packages/common/src/cqrs/testing/index.ts) reproduces the commit/rollback, durable outbox
filtering, and best-effort post-commit broadcast behavior of `createTxRunner` in memory, recording `"commit"` /
`"rollback"` in `log`.

## Test database

[`createTestDatabase()`](../packages/common/src/db/testing/test-database.ts) starts an in-memory PGlite instance and
applies [apps/api/drizzle/postgres](../apps/api/drizzle/postgres), the same migrations production runs. It returns
`{ pglite, db, runInTx, createTxRunner, close }`. PGlite is single-connection, so concurrent transactions cannot be
tested; conditional updates are tested sequentially.

## Not covered by the suite

Real Postgres concurrency, Redis Lua scripts, BullMQ, and browser cookie behavior. Verify them in an integration
or staging environment. There is no browser end-to-end suite.
