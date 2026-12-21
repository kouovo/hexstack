# API

- [Endpoints](#endpoints)
- [HTTP pipeline](#http-pipeline)
- [RPC procedures](#rpc-procedures)
- [REST: `GET /todos`](#rest-get-todos)
- [Calling the API with curl](#calling-the-api-with-curl)
- [Web client](#web-client)
- [CLI](#cli)

## Endpoints

| Path        | Description                                                                          |
| ----------- | ------------------------------------------------------------------------------------ |
| `/health`   | `{ "status": "ok" }` — liveness, no external I/O                             |
| `/readyz`   | Readiness: Postgres `SELECT 1` + Redis `PING` within 2 s (503 when degraded) plus non-failing `outbox` backlog stats |
| `/rpc/*`    | oRPC router from [`@app/api-contract`](../packages/api-contract/src/router.ts)        |
| `/todos`    | REST example, served by the todo context's [HTTP port](../packages/todo/src/ports/http.ts) |

[`createApp()`](../apps/api/src/app.ts) builds the Hono app from explicit dependencies (`todo`, `identity`, `publicErrors`);
[`runtime.ts`](../apps/api/src/runtime.ts) and [`index.ts`](../apps/api/src/index.ts) wire infrastructure and contexts,
start the server, outbox relay, and maintenance jobs, and handle `SIGTERM`/`SIGINT` with `runtime.close()`. Tests call
`createApp()` with in-memory stores and `app.request()`.

## HTTP pipeline

Middleware, in order:

| Middleware                                                                    | Behavior                                                                                            |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| CORS                                                                          | Exact origins from `CORS_ORIGINS`, credentials allowed                                              |
| [request-context](../apps/api/src/middlewares/request-context.ts)              | `x-request-id` (generated if absent), socket client address, explicit Hono `callContext` variable |
| [csrf](../apps/api/src/middlewares/csrf.ts)                                    | Unsafe methods: `Sec-Fetch-Site` / `Origin` must be same-origin or a trusted origin                 |
| [authenticate](../packages/identity/src/ports/http.ts)                         | Session cookie → `CallContext.principal`; sliding refresh; clears invalid cookies; `Cache-Control: no-store` |
| `timing`                                                                      | `Server-Timing` header                                                                              |

`authenticate` never rejects a request; procedures only require a signed-in caller unless marked public, and use cases
enforce their declared permissions via `withAuth`.

## RPC procedures

Procedures are built with [`rpcQuery` / `rpcMutation`](../packages/common/src/rpc/procedure.ts):

| Meta                                   | Effect                                                                  |
| -------------------------------------- | ----------------------------------------------------------------------- |
| (none)                                 | Requires a signed-in caller (401 otherwise); permissions are enforced by the use case |
| `public: true`                         | No sign-in required                                                     |

`rpcQuery` is served on GET, `rpcMutation` on POST; `StrictGetMethodPlugin` rejects GET calls to mutations. The
"Access" column below lists the permissions the backing use case declares and enforces for every entry point.

| Procedure            | Type     | Access            | Input                                         | Output                  |
| -------------------- | -------- | ----------------- | --------------------------------------------- | ----------------------- |
| `ping`               | query    | public            | —                                             | `"pong"`                |
| `auth.signUp`        | mutation | public            | `{ email, password }`                         | `{ user }` + cookie     |
| `auth.signIn`        | mutation | public            | `{ email, password }`                         | `{ user }` + cookie     |
| `auth.signOut`       | mutation | signed in         | —                                             | `{ ok: true }`          |
| `auth.signOutAll`    | mutation | signed in         | —                                             | `{ ok: true }`          |
| `auth.me`            | query    | public            | —                                             | `{ user, permissions }` or `null` |
| `user.list`          | query    | `user:list`       | `{ email?, limit?, cursor? }`                 | `{ users, nextCursor }` |
| `user.assignRole`    | mutation | `user:assignRole` | `{ userId, role }`                            | `UserDTO`              |
| `todo.create`        | mutation | `todo:create`     | `{ title }`                                   | `TodoDTO`              |
| `todo.complete`      | mutation | `todo:complete`   | `{ todoId }`                                  | `TodoDTO`              |
| `todo.archive`       | mutation | `todo:archive`    | `{ todoId }`                                  | `TodoDTO`              |
| `todo.list`          | query    | `todo:read`       | `{ status?, limit?, cursor? }`                | `{ todos, nextCursor }` |

The session token is only ever sent in the `HttpOnly` cookie, never in a response body. The wire format is oRPC's
(`{ "json": … }` envelope). Errors: see [errors.md](errors.md#http-and-rpc).

DTOs: [`TodoDTO`](../packages/todo/src/app/todo.dto.ts) (`id`, `title`, `status`, `completedAt`,
`completionNotifiedAt`, `createdAt`, `updatedAt`), [`UserDTO`](../packages/identity/src/app/user.dto.ts)
(`id`, `email`, `role`, `createdAt`).

List queries return keyset pages: `{ users | todos, nextCursor }`. Pass the previous page's `nextCursor` as `cursor`
to continue; `nextCursor` is `null` on the last page. Cursors are opaque base64url strings encoding the full
`(created_at, id)` ordering tuple, so pages stay stable while new rows arrive and never skip or repeat a row. An
invalid cursor is a 400 (`InvalidInput`). List order is fixed per endpoint: users oldest first, todos newest first.

## REST: `GET /todos`

A hand-written adapter for the same `ListTodosQuery` as `todo.list`.

| Parameter | Type                                | Default |
| --------- | ----------------------------------- | ------- |
| `status`  | `open` \| `completed` \| `archived` | any     |
| `limit`   | integer 1–100                       | 50      |
| `cursor`  | opaque `nextCursor` from the previous page | first page |

| Response                                                            | When                                    |
| ------------------------------------------------------------------- | --------------------------------------- |
| 200 `{ "todos": [TodoDTO, …], "nextCursor": string \| null }`       | Success                                 |
| 401 `{ "_tag": "UnauthorizedError" }`                              | No valid session                        |
| 403 `{ "_tag": "ForbiddenError" }`                                 | Role lacks `todo:read`                  |
| 400 `{ "_tag": "InvalidInput" }`                                    | `status`, `limit` or `cursor` is invalid |

Hono routes do not run oRPC middleware, but the route calls the same `todo.list(callContext, params)` use case directly,
so its declared `todo:read` permission is enforced there. Expected failures project through the passed
`PublicErrorCatalog`.

## Calling the API with curl

Create an account in the web UI first. The cookie jar holds a session secret.

```sh
read -rs -p 'Password: ' PASSWORD; echo; export PASSWORD
umask 077
node -e 'console.log(JSON.stringify({json:{email:process.argv[1],password:process.env.PASSWORD}}))' you@example.com |
  curl -c /tmp/app-cookies -X POST localhost:3001/rpc/auth/signIn -H 'content-type: application/json' --data-binary @-
unset PASSWORD

curl -b /tmp/app-cookies -X POST localhost:3001/rpc/todo/create -H 'content-type: application/json' -d '{"json":{"title":"hello"}}'
curl -b /tmp/app-cookies -X POST localhost:3001/rpc/todo/complete -H 'content-type: application/json' -d '{"json":{"todoId":"<id>"}}'
curl -b /tmp/app-cookies localhost:3001/rpc/todo/list
curl -b /tmp/app-cookies 'localhost:3001/todos?status=open&limit=10'
rm /tmp/app-cookies
```

`completionNotifiedAt` is set asynchronously by the outbox worker after `todo.complete`.

## Web client

[apps/web](../apps/web): Next.js App Router, React, TanStack Query, Tailwind v4.

| File                                          | Contents                                                                                     |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [orpc.ts](../apps/web/app/orpc.ts)             | `createRPCClient()` from `@app/api-contract/client`; TanStack Query utilities (`orpc.todo.*`) |
| [account.tsx](../apps/web/app/account.tsx)     | Sign-up, sign-in, sign-out (one or all devices); clears private query caches on account change |
| [todos.tsx](../apps/web/app/todos.tsx)         | Todo list and mutations; polls while a completion notification is pending                   |
| [users.tsx](../apps/web/app/users.tsx)         | Admin role assignment                                                                        |

- The client is typed by `AppRouter`; changing a procedure's input or output is a compile error in the web app.
  The browser bundle contains only the client and `@app/common/env/client`, never server code.
- Requests use `credentials: "include"`; the browser owns the `HttpOnly` cookie.
- `NEXT_PUBLIC_RPC_URL` is read by the running web server and injected before hydration, so one image works in every
  environment.
- The UI hides controls based on `auth.me` permissions; server-side RBAC is authoritative.

## CLI

[apps/cli](../apps/cli) (`pnpm cli …`, or `node dist/cli.js` in the API image):

| Command                                                      | Description                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------------- |
| `db migrate`                                                 | Apply pending migrations                                            |
| `user role <email> <admin\|member\|viewer>`                  | Assign a role through `AssignRoleCommand`; never creates an account |

Every command accepts `--json`. The CLI wires infrastructure lazily on first use only: `db migrate` does not connect to
Redis, and `services.close()` tears down open connections on exit. Running the CLI uses an explicit operator
`CallContext` so application-layer authorization still runs.
