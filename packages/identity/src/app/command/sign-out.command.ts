import { defineCommand, type RequestHandler, type RequestPayload } from "@app/common/cqrs";
import { singleton } from "@app/common/di";
import { z } from "@app/common/zod";
import { Result } from "better-result";

import { UserId, userIdSchema } from "../../domain/user/user-id.value-object";
import { type SessionService, injectSessionService } from "../session.service";

/** Sign out this device: the session row is deleted, not just the cookie. */
export const SignOutCommand = defineCommand("auth.sign-out", z.object({ sessionId: z.string().min(1) }), { permissions: {} }).returns<
  Result<void, never>
>();
export type SignOutCommand = RequestPayload<typeof SignOutCommand>;

@singleton()
export class SignOutCommandHandler implements RequestHandler<typeof SignOutCommand> {
  constructor(@injectSessionService() private readonly sessions: SessionService) {}

  async execute(command: SignOutCommand): Promise<Result<void, never>> {
    await this.sessions.revoke(command.sessionId);
    return Result.ok();
  }
}

const signOutAllCommand = z.object({ userId: userIdSchema }).transform((input) => ({
  userId: UserId.rehydrate(input.userId),
}));

/** Sign out every device, e.g. after a lost laptop. */
export const SignOutAllCommand = defineCommand("auth.sign-out-all", signOutAllCommand, { permissions: {} }).returns<Result<void, never>>();
export type SignOutAllCommand = RequestPayload<typeof SignOutAllCommand>;

@singleton()
export class SignOutAllCommandHandler implements RequestHandler<typeof SignOutAllCommand> {
  constructor(@injectSessionService() private readonly sessions: SessionService) {}

  async execute(command: SignOutAllCommand): Promise<Result<void, never>> {
    await this.sessions.revokeAll(command.userId);
    return Result.ok();
  }
}
