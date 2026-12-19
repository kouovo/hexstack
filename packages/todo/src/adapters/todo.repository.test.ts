import { DomainEventTracker } from "@app/common/cqrs";
import { parsedHandler } from "@app/common/cqrs/testing";
import { OUTBOX_TOPIC } from "@app/common/db";
import { createOutboxEventBus } from "@app/common/db";
import { ApplicationTransactionAdapter } from "@app/common/db";
import { createTestDatabase, type TestDatabase } from "@app/common/db/testing";
import { outboxEventNames } from "@app/common/events";
import type { DomainEventPublisher } from "@app/common/events";
import { Message } from "@millstream/core";
import { unwrapEnvelope } from "@millstream/forwarder";
import { Result, TaggedError } from "better-result";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import { ArchiveTodoCommandHandler, archiveTodoCommand } from "../app/command/archive-todo.command";
import { CompleteTodoCommandHandler, completeTodoCommand } from "../app/command/complete-todo.command";
import { CreateTodoCommandHandler, createTodoCommand } from "../app/command/create-todo.command";
import { NotifyTodoCompletedEventHandler } from "../app/event/notify-todo-completed-event.handler";
import { toTodoRecord } from "../app/todo.mapper";
import { TodoCompletedEvent } from "../domain/todo/events/todo-completed.event";
import { TodoIdSpecification } from "../domain/todo/specs/todo-id.specification";
import { TodoStatusSpecification } from "../domain/todo/specs/todo-status.specification";
import { TodoId } from "../domain/todo/todo-id.value-object";
import { TodoStatus } from "../domain/todo/todo-status.value-object";
import { TodoTitle } from "../domain/todo/todo-title.value-object";
import { TodoEntity } from "../domain/todo/todo.entity";
import { TODO_SUBSCRIPTIONS } from "../ports/events";
import { TODO_TABLE } from "./todo.database";
import { KyselyTodoRepository, type TodoRepository } from "./todo.repository";

const ok = <T, E>(result: Result<T, E>): T => {
  if (Result.isError(result)) throw result.error;
  return result.value;
};

let db: TestDatabase;
let repo: KyselyTodoRepository;
let outbox: DomainEventPublisher;
let transaction: ApplicationTransactionAdapter;

const noEventBus = { publishMany: async () => [] };
const repository = (target: DomainEventPublisher = outbox) =>
  new KyselyTodoRepository(db.transactions, new DomainEventTracker(transaction, target, noEventBus, outboxEventNames(TODO_SUBSCRIPTIONS)));
/** Fixture writes: an aggregate with events can only be persisted in a transaction. */
const write = async <T>(work: () => Promise<T>): Promise<T> => {
  const result = await transaction.run(async () => Result.ok(await work()));
  return ok(result);
};

beforeAll(async () => {
  db = await createTestDatabase();
  transaction = new ApplicationTransactionAdapter(db.transactions);
  outbox = createOutboxEventBus(db.transactions);
  repo = repository();
}, 30_000);
beforeEach(async () => {
  await db.pglite.exec(`DELETE FROM ${TODO_TABLE}; DELETE FROM ${OUTBOX_QUEUE_TABLE};`);
});
afterAll(async () => {
  await db?.close();
});

const OUTBOX_QUEUE_TABLE = `millstream_queue_${OUTBOX_TOPIC}`;

type PendingEntry = { id: string; eventName: string; event: Record<string, unknown> };

/** Unrelayed outbox entries, decoded the way the relay does. */
async function pending(): Promise<PendingEntry[]> {
  const { rows } = await db.pglite.query<{ uuid: string; payload: Uint8Array; metadata: Record<string, string> }>(
    `SELECT uuid, payload, metadata FROM ${OUTBOX_QUEUE_TABLE} ORDER BY id`,
  );
  return rows.map((row) => {
    const { destinationTopic, message } = unwrapEnvelope(new Message(row.uuid, Buffer.from(row.payload), row.metadata));
    return {
      id: message.uuid,
      eventName: destinationTopic,
      event: JSON.parse(message.payload.toString("utf8")) as Record<string, unknown>,
    };
  });
}

function handlers() {
  const create = new CreateTodoCommandHandler(repo, transaction);
  const complete = new CompleteTodoCommandHandler(repo, transaction);
  const archive = new ArchiveTodoCommandHandler(repo, transaction);
  return {
    create: parsedHandler(createTodoCommand, (input) => create.execute(input)),
    complete: parsedHandler(completeTodoCommand, (input) => complete.execute(input)),
    archive: parsedHandler(archiveTodoCommand, (input) => archive.execute(input)),
  };
}

test("round-trips an entity through the table", async () => {
  const todo = TodoEntity.create(ok(TodoTitle.create("persist me")));
  await write(() => repo.insert(todo));
  const loaded = await repo.findOne(new TodoIdSpecification(todo.id));
  expect(loaded?.title.value).toBe("persist me");
  expect(loaded?.status.value).toBe("open");
  expect(await repo.find(undefined, { limit: 10 })).toHaveLength(1);
});

test("toTodoRecord -> SQL -> toTodoEntity round-trips every column", async () => {
  const at = new Date("2024-01-01T00:00:00.000Z");
  const todo = TodoEntity.create(ok(TodoTitle.create("columns")), at);
  todo.complete(at).unwrap();
  await write(() => repo.insert(todo));
  const loaded = await repo.findOne(new TodoIdSpecification(todo.id));
  expect(toTodoRecord(loaded!)).toEqual(toTodoRecord(todo));
});

const ids = async (spec: Parameters<TodoRepository["find"]>[0]) =>
  (await repo.find(spec, { limit: 10 })).map((todo) => todo.title.value).toSorted();

test("specifications are translated to SQL, including and / or / not", async () => {
  const [a, b, c] = ["a", "b", "c"].map((title) => TodoEntity.create(ok(TodoTitle.create(title))));
  for (const todo of [a!, b!, c!]) await write(() => repo.insert(todo));
  b!.complete().unwrap();
  await write(() => repo.updateIfStatus(b!, "open"));

  const isOpen = new TodoStatusSpecification(TodoStatus.open());
  const isA = new TodoIdSpecification(a!.id);

  expect(await ids(undefined)).toEqual(["a", "b", "c"]);
  expect(await ids(isOpen)).toEqual(["a", "c"]);
  expect(await ids(isOpen.not())).toEqual(["b"]);
  expect(await ids(isOpen.and(isA))).toEqual(["a"]);
  expect(await ids(isA.or(new TodoStatusSpecification(ok(TodoStatus.create("completed")))))).toEqual(["a", "b"]);
  // The same spec evaluated in memory agrees with the SQL translation.
  expect([a!, b!, c!].filter((todo) => isOpen.not().isSatisfiedBy(todo)).map((todo) => todo.title.value)).toEqual(["b"]);
});

test("updateIfStatus only wins against the expected stored status", async () => {
  const todo = TodoEntity.create(ok(TodoTitle.create("race")));
  await write(() => repo.insert(todo));
  todo.complete().unwrap();
  expect(await write(() => repo.updateIfStatus(todo, "open"))).toBe(true);
  // A stale writer that also loaded the row while it was open now loses.
  expect(await write(() => repo.updateIfStatus(todo, "open"))).toBe(false);
  expect((await repo.findOne(new TodoIdSpecification(todo.id)))?.status.value).toBe("completed");
});

test("persisting an aggregate with events outside a transaction throws before writing", async () => {
  const todo = TodoEntity.create(ok(TodoTitle.create("no transaction")));
  await expect(repo.insert(todo)).rejects.toThrow(/outside a transaction/);
  expect(await repo.findOne(new TodoIdSpecification(todo.id))).toBeUndefined();
});

test("markCompletionNotified succeeds once, and only for completed todos", async () => {
  const todo = TodoEntity.create(ok(TodoTitle.create("notify")));
  await write(() => repo.insert(todo));
  expect(await repo.markCompletionNotified(todo.id, new Date())).toBe(false);
  todo.complete().unwrap();
  await write(() => repo.updateIfStatus(todo, "open"));
  expect(await repo.markCompletionNotified(todo.id, new Date())).toBe(true);
  expect(await repo.markCompletionNotified(todo.id, new Date())).toBe(false);
});

test("complete commits the todo row and its outbox row together", async () => {
  const { create, complete } = handlers();
  const created = ok(await create.execute({ title: "end to end" }));
  // TodoCreatedEvent has no outbox subscription, so it is not stored.
  expect(await pending()).toEqual([]);

  ok(await complete.execute({ todoId: created.id }));
  const [entry] = await pending();
  expect(entry).toMatchObject({ id: expect.stringMatching(/^event/), eventName: TodoCompletedEvent.name });
  expect(entry!.event).toEqual({ todoId: created.id, completedAt: expect.any(String) });
});

test("archive persists the status but writes no outbox row (no outbox subscription)", async () => {
  const { create, archive } = handlers();
  const created = ok(await create.execute({ title: "archive me" }));
  ok(await archive.execute({ todoId: created.id }));
  expect((await repo.findOne(new TodoIdSpecification(ok(TodoId.create(created.id)))))?.status.value).toBe("archived");
  expect(await pending()).toEqual([]);
});

test("a failing outbox insert rolls back the status change", async () => {
  const brokenOutbox = {
    publishMany: async () => {
      throw new Error("outbox down");
    },
  };
  const created = ok(await handlers().create.execute({ title: "atomic" }));
  const complete = new CompleteTodoCommandHandler(repository(brokenOutbox), transaction);

  await expect(complete.execute(completeTodoCommand.parse({ todoId: created.id }))).rejects.toThrow("outbox down");
  expect((await repo.findOne(new TodoIdSpecification(ok(TodoId.create(created.id)))))?.status.value).toBe("open");
});

test("outbox handler is idempotent against the real table", async () => {
  const { create, complete } = handlers();
  const created = ok(await create.execute({ title: "deliver twice" }));
  ok(await complete.execute({ todoId: created.id }));

  const notify = new NotifyTodoCompletedEventHandler(repo, {
    get: async () => undefined,
    set: async () => {},
    delete: async () => {},
    bumpVersion: async () => {},
    getOrSet: (_key, load) => load(),
    getOrSetVersioned: (_namespace, load) => load(),
  });
  await notify.handle({ todoId: created.id, completedAt: new Date() });
  const first = (await repo.findOne(new TodoIdSpecification(ok(TodoId.create(created.id)))))?.completionNotifiedAt;
  await notify.handle({ todoId: created.id, completedAt: new Date() });
  const second = (await repo.findOne(new TodoIdSpecification(ok(TodoId.create(created.id)))))?.completionNotifiedAt;

  expect(first).toBeInstanceOf(Date);
  expect(second).toEqual(first);
});

class ExpectedFailure extends TaggedError("ExpectedFailure")<{ message: string }> {
  readonly kind = "internal";
  readonly retryable = false;
}

test("an Err result after a write rolls the real transaction back: no todo row, no outbox row", async () => {
  const todo = TodoEntity.create(ok(TodoTitle.create("never committed")));
  todo.clearDomainEvents();
  todo.complete().unwrap();

  const failure = new ExpectedFailure({ message: "rule broken after the write" });
  const result = await transaction.run(async () => {
    await repo.insert(todo);
    return Result.err(failure);
  });
  expect(Result.isError(result)).toBe(true);
  expect(Result.isError(result) && result.error).toBe(failure);
  expect(await repo.findOne(new TodoIdSpecification(todo.id))).toBeUndefined();
  expect(await pending()).toEqual([]);
});

test("completing a completed todo through the real handler returns Err and leaves the row and outbox untouched", async () => {
  const { create, complete } = handlers();
  const created = ok(await create.execute({ title: "complete twice" }));
  ok(await complete.execute({ todoId: created.id }));
  const before = await repo.findOne(new TodoIdSpecification(ok(TodoId.create(created.id))));
  await db.pglite.exec(`DELETE FROM ${OUTBOX_QUEUE_TABLE};`); // relay the first completion

  expect(await complete.execute({ todoId: created.id })).toMatchObject({
    status: "error",
    error: {
      _tag: "TodoTransitionNotAllowedError",
      from: "completed",
    },
  });
  const after = await repo.findOne(new TodoIdSpecification(ok(TodoId.create(created.id))));
  expect(after?.updatedAt).toEqual(before?.updatedAt);
  expect(await pending()).toEqual([]);
});
