import type { SpecVisitor } from "@app/common/ddd";

import type { UserEmailSpecification } from "./specs/user-email.specification";
import type { UserIdSpecification } from "./specs/user-id.specification";
import type { UserRoleSpecification } from "./specs/user-role.specification";

export interface UserSpecVisitor extends SpecVisitor {
  id(spec: UserIdSpecification): void;
  email(spec: UserEmailSpecification): void;
  role(spec: UserRoleSpecification): void;
}
