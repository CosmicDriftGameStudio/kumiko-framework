import {
  type EntityTableMeta,
  type EventStoreExecutor,
  WritePurposes,
} from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type UserDataDeleteHook } from "@cosmicdrift/kumiko-framework/engine";

// Tenant-scoped erasure is only safe when the tenant is effectively single-user
// (set by the forget orchestrator from the app's tenantModel + a runtime
// sole-member check). In a multi-user tenant this stays a no-op: deleting by
// tenant would destroy co-members' rows. anonymize is also a no-op — these rows
// carry no person-link to strip, so a retention hold simply keeps them.
export function tenantScopedDelete(
  table: EntityTableMeta,
  executor: EventStoreExecutor,
): UserDataDeleteHook {
  return async (ctx, strategy) => {
    // skip: multi-user tenant — a tenant-wide delete would destroy co-members' rows
    if (ctx.tenantModel !== "single-user") return;
    // skip: anonymize is a no-op — the rows carry no per-user PII to strip
    if (strategy === "anonymize") return;
    // Per-row via the executor (event -> rebuild-safe): a bulk deleteMany is
    // eventless, so a projection rebuild resurrects the rows. One event per row and no deadline: forget
    // only fires for single-user tenants, but a long-lived ledger can still hold many rows.
    const systemUser = createSystemUser(ctx.tenantId);
    const rows = await ctx.db.selectMany<{ id: string }>(table, { tenantId: ctx.tenantId });
    for (const row of rows) {
      await executor.delete({ id: row.id }, systemUser, ctx.db, {
        writePurpose: WritePurposes.erasure,
      });
    }
  };
}
