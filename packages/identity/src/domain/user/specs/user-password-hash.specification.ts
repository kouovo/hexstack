import type { PasswordHash } from "../password-hash.value-object";
import type { UserEntity } from "../user.entity";
import type { UserSpecVisitor } from "../user.type";
import { UserSpecification } from "./user.specification";

export class UserPasswordHashSpecification extends UserSpecification {
  constructor(public readonly passwordHash: PasswordHash) {
    super();
  }

  isSatisfiedBy(user: UserEntity): boolean {
    return user.passwordHash.equals(this.passwordHash);
  }

  accept(visitor: UserSpecVisitor): void {
    visitor.passwordHash(this);
  }
}
