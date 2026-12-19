import type { Expression, ExpressionBuilder, SqlBool } from "kysely";

import type { Specification, SpecVisitor } from "../ddd/specification";

/**
 * Base class for SQL query visitors: turns a specification tree into Kysely conditions.
 * Subclasses implement one method per concrete spec and call {@link addCond}.
 */
export abstract class QueryVisitor<T, DB extends object = Record<string, unknown>, TB extends keyof DB = keyof DB> {
  #isNot = false;
  #conds: Expression<SqlBool>[] = [];

  constructor(protected readonly eb: ExpressionBuilder<DB, TB>) {}

  protected setIsNot(isNot: boolean): void {
    this.#isNot = isNot;
  }

  /** Accepts `spec` into this visitor (if given) and returns the accumulated condition (and-true when empty). */
  $where(spec: Specification<T, SpecVisitor> | undefined): Expression<SqlBool> {
    if (spec) {
      spec.accept(this);
    }

    return this.cond;
  }

  protected addCond(cond: Expression<SqlBool>): void {
    this.#conds.push(this.#isNot ? this.eb.not(cond) : cond);
  }

  get cond(): Expression<SqlBool> {
    const conds = this.#conds;
    if (!conds.length) {
      return this.eb.and([]);
    }

    if (conds.length === 1) {
      const [cond] = conds;
      if (cond) {
        return this.#isNot ? this.eb.not(cond) : cond;
      }
    }

    const cond = this.eb.and(conds);
    return this.#isNot ? this.eb.not(cond) : cond;
  }

  and(left: Specification<T, SpecVisitor>, right: Specification<T, SpecVisitor>): this {
    const lv = this.clone();
    left.accept(lv);

    const rv = this.clone();
    right.accept(rv);

    this.addCond(this.eb.and([lv.cond, rv.cond]));
    return this;
  }

  or(left: Specification<T, SpecVisitor>, right: Specification<T, SpecVisitor>): this {
    const lv = this.clone();
    left.accept(lv);

    const rv = this.clone();
    right.accept(rv);

    this.addCond(this.eb.or([lv.cond, rv.cond]));
    return this;
  }

  not(spec: Specification<T, SpecVisitor>): this {
    const v = this.clone();
    v.setIsNot(true);

    spec.accept(v);

    v.setIsNot(false);
    this.addCond(v.cond);
    return this;
  }

  clone(): this {
    return this;
  }
}
