import type { EntityTableMeta } from "@cosmicdrift/kumiko-framework/db";
import {
  declareEscapeHatch,
  type TenantDataHookCtx,
  type TenantDestroyHookResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { archiveStream, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";

export const TENANT_DESTROY_ARCHIVED_BY = "tenant-lifecycle:destroy";
export const TENANT_DESTROY_ARCHIVE_REASON = "tenant_destroy";

const ARCHIVE_DELETE_BATCH_SIZE = 500;

export type ArchiveAndDeleteOutcome = {
  // Ids removed by this call only; rows removed by an earlier tick are not listed again.
  readonly ids: readonly string[];
  readonly done: boolean;
};

export function archiveOutcomeToHookResult(
  outcome: ArchiveAndDeleteOutcome,
): TenantDestroyHookResult {
  return outcome.done
    ? { done: true, processed: outcome.ids.length }
    : { done: false, processed: outcome.ids.length };
}

// Archiving first means a later projection rebuild cannot resurrect the deleted rows. Works in
// batches and hands back { done: false } at ctx.deadlineAt; the next tick resumes with the rest.
export async function archiveAndDeleteTenantRowsInBatches(
  ctx: TenantDataHookCtx,
  table: EntityTableMeta,
  aggregateType: string,
  escapeHatchReason: string,
): Promise<ArchiveAndDeleteOutcome> {
  declareEscapeHatch({ reason: escapeHatchReason, grants: ["unsafeRaw"] });
  const ids: string[] = [];
  for (;;) {
    const batch = await ctx.db.selectMany<{ id: string }>(
      table,
      { tenantId: ctx.tenantId },
      { limit: ARCHIVE_DELETE_BATCH_SIZE, orderBy: { col: "id" } },
    );
    if (batch.length === 0) return { ids, done: true };
    for (const row of batch) {
      await archiveStream(ctx.db.unsafeRawAllTenants(), {
        tenantId: ctx.tenantId,
        aggregateId: row.id,
        aggregateType,
        archivedBy: TENANT_DESTROY_ARCHIVED_BY,
        reason: TENANT_DESTROY_ARCHIVE_REASON,
      });
    }
    const batchIds = batch.map((row) => row.id);
    await ctx.db.deleteMany(table, { tenantId: ctx.tenantId, id: { in: batchIds } });
    ids.push(...batchIds);
    if (batch.length < ARCHIVE_DELETE_BATCH_SIZE) return { ids, done: true };
    if (ctx.deadlineAt !== undefined && Date.now() >= ctx.deadlineAt) return { ids, done: false };
  }
}

export async function archiveAndDeleteTenantRows(
  ctx: TenantDataHookCtx,
  table: EntityTableMeta,
  aggregateType: string,
  escapeHatchReason: string,
): Promise<readonly string[]> {
  const ids: string[] = [];
  for (;;) {
    const outcome = await archiveAndDeleteTenantRowsInBatches(
      { ...ctx, deadlineAt: undefined },
      table,
      aggregateType,
      escapeHatchReason,
    );
    ids.push(...outcome.ids);
    if (outcome.done) return ids;
  }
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
    const events = await ctx.db.selectMany<{ readonly aggregateId: string }>(
      eventsTable,
      { aggregateType },
      { fields: ["aggregateId"], distinctOn: ["aggregateId"] },
    );
    for (const { aggregateId } of events) {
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
