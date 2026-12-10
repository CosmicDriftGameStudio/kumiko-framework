import { type EntityTableMeta, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { declareEscapeHatch, type TenantDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";
import { archiveStream, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";

export const TENANT_DESTROY_ARCHIVED_BY = "tenant-lifecycle:destroy";
export const TENANT_DESTROY_ARCHIVE_REASON = "tenant_destroy";

// Archiving first means a later projection rebuild cannot resurrect the deleted rows.
export async function archiveAndDeleteTenantRows(
  ctx: TenantDataHookCtx,
  table: EntityTableMeta,
  aggregateType: string,
  escapeHatchReason: string,
): Promise<readonly string[]> {
  declareEscapeHatch({ reason: escapeHatchReason, grants: ["unsafeRaw"] });
  const rows = await ctx.db.selectMany<{ id: string }>(table, { tenantId: ctx.tenantId });
  for (const row of rows) {
    await archiveStream(ctx.db.unsafeRawAllTenants(), {
      tenantId: ctx.tenantId,
      aggregateId: row.id,
      aggregateType,
      archivedBy: TENANT_DESTROY_ARCHIVED_BY,
      reason: TENANT_DESTROY_ARCHIVE_REASON,
    });
  }
  await ctx.db.deleteMany(table, { tenantId: ctx.tenantId });
  return rows.map((row) => row.id);
}

// For streams without an entity row (event-only aggregates); archiving is an upsert, so a re-run is harmless.
export async function archiveTenantStreamsOfTypes(
  ctx: TenantDataHookCtx,
  aggregateTypes: readonly string[],
  escapeHatchReason: string,
): Promise<readonly string[]> {
  if (aggregateTypes.length === 0) return [];
  declareEscapeHatch({ reason: escapeHatchReason, grants: ["unsafeRaw"] });
  const raw = ctx.db.unsafeRawAllTenants();
  const archivedIds: string[] = [];
  for (const aggregateType of aggregateTypes) {
    // The raw runner does not filter by tenant itself.
    const events = await selectMany<{ readonly aggregateId: string }>(
      raw,
      eventsTable,
      { tenantId: ctx.tenantId, aggregateType },
      { fields: ["aggregateId"] },
    );
    for (const aggregateId of new Set(events.map((event) => event.aggregateId))) {
      await archiveStream(raw, {
        tenantId: ctx.tenantId,
        aggregateId,
        aggregateType,
        archivedBy: TENANT_DESTROY_ARCHIVED_BY,
        reason: TENANT_DESTROY_ARCHIVE_REASON,
      });
      archivedIds.push(aggregateId);
    }
  }
  return archivedIds;
}
