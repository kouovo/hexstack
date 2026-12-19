/** Visitor that translates a specification tree (e.g. to a SQL query). */
export interface SpecVisitor {
  and(left: Specification, right: Specification): this;
  or(left: Specification, right: Specification): this;
  not(spec: Specification): this;
  clone(): this;
}

/**
 * T: the entity it matches. V: the visitor that translates it (e.g. to SQL).
 */
export abstract class Specification<T = unknown, V extends SpecVisitor = SpecVisitor> {
  abstract isSatisfiedBy(t: T): boolean;
  abstract accept(v: V): void;

  and(s: Specification<T, V>): Specification<T, V> {
    return new And(this, s);
  }

  or(s: Specification<T, V>): Specification<T, V> {
    return new Or(this, s);
  }

  not(): Not<T, V> {
    return new Not(this);
  }
}

class And<T, V extends SpecVisitor> extends Specification<T, V> {
  constructor(
    private readonly left: Specification<T, V>,
    private readonly right: Specification<T, V>,
  ) {
    super();
  }

  isSatisfiedBy(t: T): boolean {
    return this.left.isSatisfiedBy(t) && this.right.isSatisfiedBy(t);
  }

  accept(v: V): void {
    v.and(this.left, this.right);
  }
}

class Or<T, V extends SpecVisitor> extends Specification<T, V> {
  constructor(
    private readonly left: Specification<T, V>,
    private readonly right: Specification<T, V>,
  ) {
    super();
  }

  isSatisfiedBy(t: T): boolean {
    return this.left.isSatisfiedBy(t) || this.right.isSatisfiedBy(t);
  }

  accept(v: V): void {
    v.or(this.left, this.right);
  }
}

export class Not<T, V extends SpecVisitor> extends Specification<T, V> {
  constructor(public readonly spec: Specification<T, V>) {
    super();
  }

  isSatisfiedBy(t: T): boolean {
    return !this.spec.isSatisfiedBy(t);
  }

  accept(v: V): void {
    v.not(this.spec);
  }
}

/** Combines specs with AND; `undefined` when no spec is given. */
const and = <T, V extends SpecVisitor>(...specs: Specification<T, V>[]): Specification<T, V> | undefined => {
  const [first, ...rest] = specs;

  if (!first) return undefined;

  let s = first;
  for (const spec of rest) {
    s = s.and(spec);
  }

  return s;
};

/** Collects optional specs and builds their conjunction. */
export class SpecificationBuilder<T, V extends SpecVisitor> {
  private readonly specs: Specification<T, V>[] = [];

  /** Adds the spec built from an already-parsed value; an undefined value adds nothing. */
  addValue<Value>(input: Value | undefined, createSpec: new (value: Value) => Specification<T, V>): this {
    if (input === undefined) return this;

    this.specs.push(new createSpec(input));
    return this;
  }

  /** Conjunction of every added spec; undefined when none was added. */
  build(): Specification<T, V> | undefined {
    return and(...this.specs);
  }
}

/** Fluent builder for a conjunction of optional specifications. */
export const specificationBuilder = <T, V extends SpecVisitor>(): SpecificationBuilder<T, V> => {
  return new SpecificationBuilder<T, V>();
};
