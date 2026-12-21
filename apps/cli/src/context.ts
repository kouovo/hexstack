import type { IdentityApp } from "@app/identity";

export type CliIdentityApp = {
  readonly listUsers: (...args: Parameters<IdentityApp["listUsers"]>) => ReturnType<IdentityApp["listUsers"]>;
  readonly assignRole: (...args: Parameters<IdentityApp["assignRole"]>) => ReturnType<IdentityApp["assignRole"]>;
};

export interface CliServices {
  getIdentityApp(): Promise<CliIdentityApp>;
  close(): Promise<void>;
}

export type AppCliContext = {
  readonly services: CliServices;
};
