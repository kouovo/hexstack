import { defineCommand as defineBaseCommand } from "@millstream/cqrs/mediator";
import { expect, test } from "vitest";

import { AUTHORIZATION_POLICY, composeAuthorizationPolicy, type PermissionDeclaration } from "../auth";
import { requestContextStorage, type RequestPrincipal } from "../context";
import { container } from "../di";
import { ForbiddenError, UnauthorizedError } from "../errors/common.errors";
import { z } from "../zod";
import { authorizationMiddleware } from "./authorization";
import { defineCommand } from "./definition";
import { Mediator } from "./mediator";

const declaration: PermissionDeclaration = {
  roles: ["admin", "member", "viewer"],
  statements: { doc: ["read"] },
  grants: { admin: { doc: ["read"] } },
};
const ReadDoc = defineCommand("doc.read", z.object({}), { permissions: { doc: ["read"] } });
const PublicPing = defineCommand("doc.ping", z.object({}), { public: true });
const Undeclared = defineBaseCommand("doc.undeclared", z.object({}));

function setup() {
  container.registerInstance(AUTHORIZATION_POLICY, composeAuthorizationPolicy([declaration]));
  const mediator = new Mediator({ middlewares: [authorizationMiddleware] });
  mediator.handle(ReadDoc, async () => {});
  mediator.handle(PublicPing, async () => {});
  mediator.handle(Undeclared, async () => {});
  return mediator;
}

const as = <T>(role: string | undefined, run: () => Promise<T>): Promise<T> => {
  const principal: RequestPrincipal | undefined = role ? { userId: "u", sessionId: "s", role } : undefined;
  return requestContextStorage.run({ requestId: "test", principal }, run);
};

test("enforces the use case's declared permission in the application layer", async () => {
  const mediator = setup();
  await expect(as("admin", () => mediator.execute(ReadDoc, {}))).resolves.toBeUndefined();
  await expect(as("viewer", () => mediator.execute(ReadDoc, {}))).rejects.toBeInstanceOf(ForbiddenError);
  await expect(as(undefined, () => mediator.execute(ReadDoc, {}))).rejects.toBeInstanceOf(UnauthorizedError);
});

test("an undeclared use case is denied for every caller", async () => {
  const mediator = setup();
  await expect(as("admin", () => mediator.execute(Undeclared, {}))).rejects.toBeInstanceOf(ForbiddenError);
  await expect(as(undefined, () => mediator.execute(Undeclared, {}))).rejects.toBeInstanceOf(ForbiddenError);
});

test("public use cases run anonymously", async () => {
  const mediator = setup();
  await expect(as(undefined, () => mediator.execute(PublicPing, {}))).resolves.toBeUndefined();
});
