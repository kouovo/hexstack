# Errors

- [Error model](#error-model)
- [Result contract](#result-contract)
- [Where errors are defined](#where-errors-are-defined)
- [Public projection](#public-projection)
- [HTTP and RPC](#http-and-rpc)
- [Background jobs](#background-jobs)
- [CLI](#cli)
- [Rules](#rules)

## Error model

Expected failures are created with [`TaggedError`](https://better-result.dev/errors/tagged-errors) from
`better-result`. A domain error is a `TaggedError` subclass that also carries the server-side fields below; together
they satisfy the structural [`DomainError`](../packages/common/src/ddd/domain-error.ts) contract:

```ts
export class TodoNotFoundError extends TaggedError("TodoNotFoundError")<{
  todoId: string;
  message: string;
}> {
  readonly kind = "not-found";
  readonly retryable = false;
  constructor(args: { todoId: string }) {
    super({ todoId: args.todoId, message: `Todo ${args.todoId} was not found…` });
  }
}
```

| Member        | Meaning                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------- |
| `_tag`        | Literal string created by `TaggedError`; the error's identity on every boundary             |
| `kind`        | Server-side category from `ErrorKind`; selects the HTTP status, never sent to clients       |
| `retryable`   | Whether a retried job can succeed (default `false`)                                         |
| fields        | Typed, error-specific data such as `todoId`, `from`/`to`, `retryAfterSeconds`               |
| `cause`       | The original error when an adapter translates a lower-level failure                         |
| `match()`     | Exhaustive discriminated matching on a `TaggedError` union                                  |
| `toJSON()`    | Diagnostic serialization from `TaggedError`; never use it as a client response             |

`DomainError` is a type, not a base class: import `isDomainError` from `@app/common/ddd` when a runtime check is
needed (the public error catalog does this). There is no second error base.

`ErrorKind` → HTTP status ([`HTTP_STATUS`](../packages/common/src/errors/public-error.ts)):

| Kind              | Status |
| ----------------- | ------ |
| `invalid-input`   | 400    |
| `unauthorized`    | 401    |
| `forbidden`       | 403    |
| `not-found`       | 404    |
| `conflict`        | 409    |
| `validation`      | 422    |
| `locked`          | 423    |
| `rate-limited`    | 429    |
| `not-implemented` | 501    |
| `unavailable`     | 503    |
| `internal`        | 500    |

A new error reuses an existing kind; the status table does not grow with the error catalog.

## Result contract

Expected failures are values: fallible operations return `Result<T, E>` from `better-result`. `Err` means the caller can
make a decision; `throw` is reserved for defects, invalid configuration and unknown infrastructure failures. Use
`Result.gen` (with `Result.await` for promises) or explicit `Result.isError` guards to compose fallible steps.

| Layer                                | Expected failure is returned as                                                                |
| ------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Value objects (`create` / `parse`)   | `Result<Value, ValidationError>`; `rehydrate` is the trusted constructor for already-validated data |
| Aggregates (`complete`, `archive`, …) | `Result<void, TransitionError>`; a rejected transition leaves the entity unchanged             |
| Commands and queries                 | `Result<DTO, ErrorUnion>`; definitions declare the full type with `.returns<Result<…>>()`       |
| Transactions                         | `ApplicationTransactionPort.run` takes `() => Promise<Result<T, E>>` and returns the same Result |
| Repositories                         | Only known recoverable outcomes are `Err` (e.g. `insert` → `Err(EmailAlreadyRegisteredError)`); driver crashes still throw |
| Storage port                         | `Result<ResultType, ObjectStorageError>` for input validation, not-found, not-implemented and provider failures |
| Rate limiter                         | `Result<boolean, RateLimiterUnavailableError>`; `Ok(false)` means bucket empty                  |
| Cache loaders                        | `getOrSet*` takes `() => Promise<Result<T, E>>` and returns `Result<T, E or NotFoundError>`     |
| Lock `using`                         | Callback returns `Result<T, E>`; contention returns `Err(LockContentionError)`                  |
| Authorization                        | `currentPrincipal()` / `authorize()` return `Result<RequestPrincipal, AuthorizationError>`      |
| Background jobs                      | `JobHandler` returns `Result<void, DomainError>`                                                |

A transaction rolls back on `Err` (returning the `Err` to the caller) and on a thrown exception (which propagates
unchanged). Before-commit hooks run only for `Ok`; after-commit hooks run after the commit and a throw there is logged
and swallowed. There are no savepoints: an outer `run` that recovers from an inner `Err` commits the inner writes.

Unexpected exceptions thrown inside `better-result` callbacks (transforms, generators, matchers) surface as `Panic`
with the original value as `cause`. `Panic` is a defect, not an expected failure; it is logged and reported as 500 at
the process boundary.

Startup/configuration faults (for example invalid storage options or missing credentials) are thrown while wiring
adapters, and low-level safety guards such as `assertLockHeld` throw when their invariant no longer holds: they have no
caller that could recover, and stay internal. A corrupted persisted row found while rehydrating an entity is treated as
a defect (`Result.unwrap()` → `Panic`).

## Where errors are defined

| Errors                                                         | File                                                                                               |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Common (`UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `LockContentionError`, …) | [common/errors/common.errors.ts](../packages/common/src/errors/common.errors.ts) |
| Object storage input errors                                    | [common/storage/storage.errors.ts](../packages/common/src/storage/storage.errors.ts)                 |
| Storage configuration faults (internal, never public)          | [common/storage/adapters/storage-configuration.errors.ts](../packages/common/src/storage/adapters/storage-configuration.errors.ts) |
| Todo                                                           | [todo/domain/todo/todo.errors.ts](../packages/todo/src/domain/todo/todo.errors.ts)                   |
| Users                                                          | [identity/domain/user/user.errors.ts](../packages/identity/src/domain/user/user.errors.ts)           |
| Sign-in / sign-up / sessions                                   | [identity/domain/auth.errors.ts](../packages/identity/src/domain/auth.errors.ts)                     |

Each file exports a union of its public errors (`TodoError`, `UserError`, `AuthError`, `CommonError`,
`StorageError`). Adapters translate only the failures they recognize (a unique-index violation on `app_user.email`
becomes `EmailAlreadyRegisteredError`) and keep the original as `cause`; anything else is rethrown unchanged.

## Public projection

A client sees an error only through an explicit projection. Each context contributes a
[`PublicErrorMap`](../packages/common/src/errors/public-error.ts) for its own union:

```ts
export const TODO_PUBLIC_ERRORS = {
  TodoNotFoundError: (error) => ({
    _tag: error._tag,
    message: "This todo no longer exists. Refresh the list.",
    metadata: { todoId: error.todoId },
  }),
  // …
} satisfies PublicErrorMap<TodoError>;
```

- `satisfies PublicErrorMap<Union>` makes the map exhaustive for the union at compile time.
- `registerApplication()` merges the common maps and every context's `publicErrors` into one
  [`PublicErrorCatalog`](../packages/common/src/errors/public-error-catalog.ts) (DI token `PUBLIC_ERROR_CATALOG`).
  A tag projected twice fails at startup.
- `projectPublicError(error)` returns `{ status, body }` for a catalogued error and `undefined` otherwise.
- An error without a projection, a `DomainError` of an internal kind included, is treated as unknown.

Projection maps: [common](../packages/common/src/errors/common.public-errors.ts),
[storage](../packages/common/src/storage/storage.public-errors.ts), [todo](../packages/todo/src/ports/public-errors.ts),
[identity](../packages/identity/src/ports/public-errors.ts).

## HTTP and RPC

| Boundary | Handler                                                                  | Known error                                                                 | Unknown error                                     |
| -------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------- |
| oRPC     | [rpc/errors.ts](../packages/common/src/rpc/errors.ts) (procedure middleware) | `ORPCError` with `HTTP_STATUS[kind]`, `message`, `data: { _tag, metadata? }` | Logged; 500, `data: { _tag: "InternalError" }`   |
| Hono     | `reportHttpError` in [http-errors.ts](../apps/api/src/http-errors.ts)     | `HTTP_STATUS[kind]`, body `{ _tag, message, metadata? }`                    | Logged; 500, `{ _tag: "InternalError" }`          |

RPC ports unwrap use-case Results with `reportRpcResult`: `Ok` returns the DTO, `Err` throws the domain error into the
procedure middleware, which projects it through the public catalog. Results never cross the wire and procedures return
plain DTOs. The Hono REST example and CSRF middleware return `reportHttpError` / `projectPublicError` responses
directly; their unhandled failures reach `app.onError`. Other Hono responses: an `HTTPException` below 500 becomes
`{ _tag: "HttpError" }`; unmatched routes become 404 `{ _tag: "NotFoundError" }`.

Clients branch on `_tag` (oRPC: `error.data._tag`), never on `message`. Developer messages, causes, stacks and
fields not selected by the projection stay on the server.

## Background jobs

The BullMQ worker ([bullmq-job-dispatcher.adapter.ts](../packages/common/src/queue/bullmq/bullmq-job-dispatcher.adapter.ts))
receives a `Result<void, DomainError>` from each handler. `Err` with `retryable === false` becomes BullMQ's
`UnrecoverableError` (no further attempts), keeping the domain error as `cause`; a retryable `Err` and any thrown
exception are rethrown so the configured attempts and backoff apply. Failures are logged by the worker's `failed`
listener.

## CLI

CLI commands consume Results and report expected failures explicitly through `AppCommand.fail`: the error's message
goes to stderr and the command exits non-zero. Unexpected exceptions still surface through Clipanion.

## Rules

- One `TaggedError` class per business failure. Return it as `Result.err`; do not throw domain errors from the domain
  or application layer.
- Domain validation failures are `validation` (422); malformed storage input is `invalid-input` (400).
- Configuration faults and broken invariants are `internal` and have no projection.
- Recover from a specific error only where recovery is part of the behavior (for example, treating "already done" as
  success in an idempotent handler). Branch on `_tag`, class or `match`, never on message text.
- Keep `Result` error unions precise on use-case and port signatures so callers must handle every expected variant.
  Catch unknown exceptions only at process and boundary shells.
