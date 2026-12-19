import type { UserEmail } from "../user-email.value-object";
import type { UserEntity } from "../user.entity";
import type { UserSpecVisitor } from "../user.type";
import { UserSpecification } from "./user.specification";

export class UserEmailSpecification extends UserSpecification {
  constructor(public readonly email: UserEmail) {
    super();
  }

  isSatisfiedBy(user: UserEntity): boolean {
    return user.email.equals(this.email);
  }

  accept(visitor: UserSpecVisitor): void {
    visitor.email(this);
  }
}
