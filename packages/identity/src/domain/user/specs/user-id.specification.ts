import type { UserId } from "../user-id.value-object";
import type { UserEntity } from "../user.entity";
import type { UserSpecVisitor } from "../user.type";
import { UserSpecification } from "./user.specification";

export class UserIdSpecification extends UserSpecification {
  constructor(public readonly id: UserId) {
    super();
  }

  isSatisfiedBy(user: UserEntity): boolean {
    return user.id.equals(this.id);
  }

  accept(visitor: UserSpecVisitor): void {
    visitor.id(this);
  }
}
