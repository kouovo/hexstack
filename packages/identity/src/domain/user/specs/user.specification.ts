import { Specification } from "@app/common/ddd";

import type { UserEntity } from "../user.entity";
import type { UserSpecVisitor } from "../user.type";

export abstract class UserSpecification extends Specification<UserEntity, UserSpecVisitor> {}
