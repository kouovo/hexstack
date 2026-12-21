import { PassThrough } from "node:stream";

import { asPasswordHash, parseUserEmail, signUpUser } from "@app/identity";
import { Result } from "better-result";
import { expect, test, vi } from "vitest";

import type { CliServices } from "../context";
import { createCli } from "../create-cli";

function setup(found = true) {
  const { user } = signUpUser(parseUserEmail("ada@example.com").unwrap(), asPasswordHash("$stub"));
  const assignRole = vi.fn(async () =>
    Result.ok({ id: user.id, email: user.email, role: "admin" as const, createdAt: new Date(0).toISOString() }),
  );
  const listUsers = vi.fn(async () =>
    Result.ok({
      users: found ? [{ id: user.id, email: user.email, role: "member" as const, createdAt: new Date(0).toISOString() }] : [],
      nextCursor: null,
    }),
  );
  const getIdentityApp = vi.fn(async () => ({ listUsers, assignRole }));
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let output = "";
  stdout.on("data", (chunk) => {
    output += chunk;
  });
  stderr.on("data", (chunk) => {
    output += chunk;
  });
  const run = (...args: string[]) =>
    createCli().run(["user", "role", ...args], {
      services: { getIdentityApp, close: async () => {} } satisfies CliServices,
      stdout,
      stderr,
    });
  return { user, run, assignRole, listUsers, getIdentityApp, output: () => output };
}

test("an operator can promote an existing account, without outputting secrets", async () => {
  const s = setup();
  expect(await s.run("ADA@example.com", "admin", "--json")).toBe(0);
  expect(s.listUsers).toHaveBeenCalledWith(expect.objectContaining({ principal: expect.objectContaining({ role: "admin" }) }), {
    email: "ada@example.com",
    limit: 1,
  });
  expect(s.assignRole).toHaveBeenCalledWith(expect.objectContaining({ principal: expect.objectContaining({ role: "admin" }) }), {
    userId: s.user.id,
    role: "admin",
  });
  expect(s.output()).toContain('"role":"admin"');
  expect(s.output()).not.toContain("password");
});

test("bad roles are rejected before any services are resolved", async () => {
  const s = setup();
  expect(await s.run("ada@example.com", "root")).not.toBe(0);
  expect(s.getIdentityApp).not.toHaveBeenCalled();
});

test("the command never silently creates an account", async () => {
  const s = setup(false);
  expect(await s.run("ada@example.com", "admin")).not.toBe(0);
  expect(s.assignRole).not.toHaveBeenCalled();
  expect(s.output()).toContain("sign up first");
});
