import type { UserRole } from "../user-role.value-object";
import type { UserEntity } from "../user.entity";
import type { UserSpecVisitor } from "../user.type";
import { UserSpecification } from "./user.specification";

export class UserRoleSpecification extends UserSpecification {
  constructor(public readonly role: UserRole) {
    super();
  }

  isSatisfiedBy(user: UserEntity): boolean {
    return user.role.equals(this.role);
  }

  accept(visitor: UserSpecVisitor): void {
    visitor.role(this);
  }
}
