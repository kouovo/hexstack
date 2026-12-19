import type { Permissions } from "../domain/rbac/permissions";
import type { UserDTO } from "./user.dto";

/** Returned by sign-up / sign-in. The transport turns `token` into a cookie and must not echo it in the body. */
export interface AuthResult {
  user: UserDTO;
  token: string;
  expiresAt: Date;
}

/** The signed-in user plus their effective permissions. */
export interface CurrentUserDTO {
  user: UserDTO;
  permissions: Permissions;
}
