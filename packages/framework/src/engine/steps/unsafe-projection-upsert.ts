// r.step.unsafeProjectionUpsert — inline read-side-projection write.
//
// Idempotent on the supplied conflict-key columns (typically the
// natural key + tenantId). Skips lifecycle hooks, field-access,
// crypto-shredding, schema-versioning, audit-trail, and read-access-log.
// See "What unsafeProjection.* skips" in
// kumiko-platform/docs/archive/plans/architecture/intern/step-vocabulary.md.
//
// Use only on tables explicitly declared via r.requires.projection in
// the owning feature. Aggregate tables (registered via r.entity) are
// rejected by boot validation — domain mutation MUST go through
// r.step.aggregate.*.

import { extractTableName } from "../../db/index.ts";
import { executeRawQuery } from "../../db/queries/raw-sql.ts";
import { quoteIdent } from "../../db/sql-identifier.ts";
import { columnSqlNameOf } from "../../db/table-introspection.ts";
import { tenantDbWriteRunner } from "../../db/tenant-db-runner.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { defineStep } from "../define-step.ts";
import type { PipelineCtx, StepInstance, StepResolver } from "../types/step.ts";
import { assertProjectionStepTarget } from "./_projection-target.ts";
import { resolveRequired } from "./_resolver-utils.ts";

type UnsafeProjectionUpsertArgs = {
  readonly table: unknown;
  readonly on: readonly string[];
  readonly row: StepResolver<Record<string, unknown>>;
};

const TENANT_ID_COLUMN = "tenantId";

function resolveColumnName(table: unknown, field: string): string {
  return columnSqlNameOf(table, field) ?? field;
}

defineStep<UnsafeProjectionUpsertArgs, void>({
  kind: "unsafeProjectionUpsert",
  run: async (args, ctx: PipelineCtx) => {
    assertProjectionStepTarget(args.table, "unsafeProjectionUpsert");
    const resolvedRow = resolveRequired(args.row, ctx);

    // Validate conflict-key columns exist in the row.
    for (const key of args.on) {
      if (!(key in resolvedRow)) {
        throw new Error(`unsafeProjectionUpsert: column "${key}" not found in row`);
      }
    }

    // Without tenantId in the conflict key, a table with row-level security off lets ON CONFLICT
    // overwrite another tenant's row; relying on RLS alone makes that a silent cross-tenant write.
    if (columnSqlNameOf(args.table, TENANT_ID_COLUMN) !== undefined) {
      if (!args.on.includes(TENANT_ID_COLUMN)) {
        throw new Error(
          `unsafeProjectionUpsert: table has a tenantId column, so "tenantId" must be part of the conflict key \`on\``,
        );
      }
      // A system-mode connection may write across tenants on purpose.
      if (ctx.db.mode !== "system" && resolvedRow[TENANT_ID_COLUMN] !== ctx.db.tenantId) {
        throw new AccessDeniedError({
          message: "unsafeProjectionUpsert: row.tenantId differs from the tenant of the connection",
        });
      }
    }

    const tableName = extractTableName(args.table, "unsafeProjectionUpsert");
    const entries = Object.entries(resolvedRow);
    const params: unknown[] = [];

    const colNames = entries.map(([k]) => quoteIdent(resolveColumnName(args.table, k)));
    const placeholders = entries.map((_, i) => `$${i + 1}`);
    for (const [, v] of entries) params.push(v);

    const conflictCols = args.on
      .map((k) => quoteIdent(resolveColumnName(args.table, k)))
      .join(", ");

    // SET clause excludes conflict-key columns.
    const setClauses: string[] = [];
    let paramIdx = entries.length + 1;
    for (const [k, v] of entries) {
      if (args.on.includes(k)) continue;
      setClauses.push(`${quoteIdent(resolveColumnName(args.table, k))} = $${paramIdx++}`);
      params.push(v);
    }

    const sqlText =
      `INSERT INTO ${quoteIdent(tableName)} (${colNames.join(", ")}) VALUES (${placeholders.join(", ")}) ` +
      `ON CONFLICT (${conflictCols}) DO UPDATE SET ${setClauses.join(", ")}`;

    await executeRawQuery(tenantDbWriteRunner(ctx.db, "unsafe projection upsert"), sqlText, params);
  },
});

export function buildUnsafeProjectionUpsertStep(args: UnsafeProjectionUpsertArgs): StepInstance {
  return { kind: "unsafeProjectionUpsert", args };
}
