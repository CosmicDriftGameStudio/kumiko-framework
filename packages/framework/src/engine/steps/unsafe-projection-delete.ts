// r.step.unsafeProjectionDelete — delete row(s) from a read-side
// projection table.
//
// Sibling to unsafeProjectionUpsert with the same boot-validation
// contract: target table must be in the owning feature's
// r.requires.projection allowlist, must NOT be a registered
// r.entity-aggregate-table. Skips the same set of framework-protections
// (lifecycle hooks, field-access, audit-trail, etc.) — see
// step-vocabulary.md "What unsafeProjection.* skips".
//
// Convention (not enforced): most legitimate read-side deletions are
// downstream of an aggregate event (e.g. delete-user → cascading
// subscription rows vanish). The right home for those is
// `r.multiStreamProjection.apply` keyed on the aggregate event, not
// an inline-step. The inline-step is appropriate when the deletion
// must commit in the same TX as the aggregate-mutation that triggered
// it (stronger consistency than an async projection). Reviewer judges.

import { deleteMany, type WhereObject } from "../../db/query.ts";
import { hasFieldProperty, requireEntityTableMeta } from "../../db/table-introspection.ts";
import { withExecutorManagedWrites } from "../../db/tenant-db.ts";
import { tenantDbWriteRunner } from "../../db/tenant-db-runner.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { defineStep } from "../define-step.ts";
import type { PipelineCtx, StepInstance, StepResolver } from "../types/step.ts";
import { assertProjectionStepTarget } from "./_projection-target.ts";
import { resolveRequired } from "./_resolver-utils.ts";

// `where` is REQUIRED — table-wide DELETE without a clause is a TRUNCATE
// in disguise, exactly the footgun the `unsafe`-prefix is meant to
// surface. If a real use-case needs full-table purge, add an explicit
// `r.step.unsafeProjectionTruncate` step rather than loosening this
// type to `SQL | undefined`.
type UnsafeProjectionDeleteArgs = {
  readonly table: unknown;
  readonly where: StepResolver<WhereObject>;
};

defineStep<UnsafeProjectionDeleteArgs, void>({
  kind: "unsafeProjectionDelete",
  run: async (args, ctx: PipelineCtx) => {
    assertProjectionStepTarget(args.table, "unsafeProjectionDelete");
    const resolvedWhere = resolveRequired(args.where, ctx);
    // Without RLS a where lacking tenantId would reach the rows of every tenant. A system-mode
    // connection keeps the tenant of its scope but may delete across tenants on purpose, so it is
    // not narrowed.
    const narrowToTenant = ctx.db.mode !== "system" && hasFieldProperty(args.table, "tenantId");
    if (
      narrowToTenant &&
      resolvedWhere["tenantId"] !== undefined &&
      resolvedWhere["tenantId"] !== ctx.db.tenantId
    ) {
      throw new AccessDeniedError({
        message: "unsafeProjectionDelete: where.tenantId differs from the tenant of the connection",
      });
    }
    const where =
      narrowToTenant && resolvedWhere["tenantId"] === undefined
        ? { ...resolvedWhere, tenantId: ctx.db.tenantId }
        : resolvedWhere;
    // The `unsafe*`-step IS the sanctioned direct projection write — it exists
    // to bypass the executor deliberately (boot-validated allowlist + reviewer
    // gate).
    await deleteMany(
      withExecutorManagedWrites(tenantDbWriteRunner(ctx.db, "unsafe projection delete")),
      requireEntityTableMeta(args.table, "unsafeProjectionDelete"),
      where,
    );
  },
});

export function buildUnsafeProjectionDeleteStep(args: UnsafeProjectionDeleteArgs): StepInstance {
  return { kind: "unsafeProjectionDelete", args };
}
