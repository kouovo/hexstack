# Persistence

- [Overview](#overview)
- [Schemas and table types](#schemas-and-table-types)
- [Stores and readers](#stores-and-readers)
- [Mappers and records](#mappers-and-records)
- [Migrations](#migrations)
- [Connection poolers](#connection-poolers)

## Overview

| Concern                  | Tool / location                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------ |
| Runtime database         | Postgres (PGlite is used only by tests)                                                          |
| Table definitions        | Drizzle, one `src/adapters/*.schema.ts` per context                                              |
| Queries                  | Kysely, via explicit `db` (reads) and `unwrapKyselyTx(tx)` (transactional writes)                |
| Migrations               | drizzle-kit, generated into [apps/api/drizzle/postgres](../apps/api/drizzle/postgres), applied by the CLI |
| Outbox table             | `millstream_queue_outbox`, owned by millstream, created by a hand-written migration              |

All contexts share one database and one migration history. Each context defines and queries only its own tables.

## Schemas and table types

Tables are defined with the helpers in [`@app/common/db/schema`](../packages/common/src/db/schema), which apply the
table prefix:

```ts
// packages/todo/src/adapters/todo.schema.ts
export const todo = pgTable("todo", { id: text("id").primaryKey(), createdAt: timestamp("created_at").defaultNow().notNull() /* … */ });

// packages/todo/src/adapters/todo.database.ts
export type TodoDatabase = KyselyTables<{ todo: typeof todo }>;
export const TODO_TABLE = tableName("todo"); // "app_todo"
```

| Table         | Owner                                                            |
| ------------- | ---------------------------------------------------------------- |
| `app_todo`    | [todo](../packages/todo/src/adapters/todo.schema.ts)              |
| `app_user`    | [identity](../packages/identity/src/adapters/identity.schema.ts)  |
| `app_session` | [identity](../packages/identity/src/adapters/identity.schema.ts)  |

A foreign key may only reference a table of the same context (`app_session.user_id` → `app_user.id`).

## Stores and readers

Outbound persistence ports live in `app/ports.ts` (`TodoStore`, `TodoReader`, `UserStore`, `UserReader`, `SessionStore`).
Each adapter file exports a Kysely factory and an in-memory factory for tests:

```ts
export function createKyselyTodoStore(db: SqlQueryBuilder): TodoStore {
  return {
    async findById(tx, id) {
      const row = await unwrapKyselyTx<TodoDatabase>(tx)
        .selectFrom(TODO_TABLE)
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? rowToTodo(row) : undefined;
    },
    // ...
  };
}
```

- Write-side store methods take an explicit `TxToken` created by `createTxRunner` and unwrap it via
  `unwrapKyselyTx<ContextDatabase>(tx)` so each context can only query its own tables and writes cannot accidentally
  escape a transaction.
- Read-side adapters (`createKyselyTodoReader`, `createKyselyUserReader`) close over `db`, select only DTO columns, and
  never hydrate domain types or password hashes.
- List reads use keyset pagination over `(created_at, id)`; the cursor codec lives in
  [`@app/common/pagination`](../packages/common/src/pagination/index.ts).

## Mappers and records

Each domain type has pure mapper functions in `app/`:

| Function           | Direction                                                          |
| ------------------ | ------------------------------------------------------------------ |
| `rowToX(record)`   | Stored record → immutable domain type (timestamps normalized)      |
| `xToRow(entity)`   | Domain type → stored record (database column names, `Date` values) |
| `toXDTO(entity)`   | Domain type → public DTO (whitelisted fields, ISO timestamps)      |

Public DTOs never contain password hashes, session secrets or tokens.

## Migrations

```sh
pnpm db:generate --name add_invoice   # drizzle-kit, config: apps/api/drizzle.config.ts
pnpm db:migrate                       # CLI: app db migrate
```

- drizzle-kit reads every `packages/*/src/adapters/*.schema.ts` and writes to `apps/api/drizzle/postgres`.
- The [migrator](../packages/common/src/db/migrate.ts) takes a session-level advisory lock, so concurrent runs
  serialize, and connects with `POSTGRES_DIRECT_URL` (default `POSTGRES_URL`).
- The API never migrates on boot. Run migrations as a deploy step before rolling out code that needs them.

## Connection poolers

No pooler is bundled. Behind a transaction-mode pooler such as PgBouncer:

- set `POSTGRES_DIRECT_URL` to Postgres itself; migrations need session state;
- code that runs through the pooler uses `set_config(..., true)` (`SET LOCAL`) inside transactions only, never session
  `SET`, session advisory locks, `LISTEN` or temporary tables; the outbox relay polls instead of using `LISTEN`;
- named prepared statements need PgBouncer ≥ 1.21 with `max_prepared_statements > 0`; otherwise set
  `POSTGRES_PREPARE=false`.
