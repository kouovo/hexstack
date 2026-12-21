import type { RoleValue } from "../domain/rbac/permissions";

/** Public shape of a user. Deliberately has no password hash. */
export interface UserDTO {
  id: string;
  email: string;
  role: RoleValue;
  createdAt: string;
}

/** One keyset page of users; `nextCursor` is null on the last page. */
export interface UserPage {
  users: UserDTO[];
  nextCursor: string | null;
}
