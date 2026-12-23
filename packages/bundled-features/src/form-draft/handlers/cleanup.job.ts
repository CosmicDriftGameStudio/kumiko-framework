// form-draft cleanup — hard-deletes drafts whose last save is older than a
// configurable retention window (system-wide, one value for the whole
// deployment — form-draft drafts are ephemeral scratch state, not a
// per-tenant compliance policy like data-retention). No perTenant fan-out:
// a single cron run reads the one config value and sweeps the whole table.
// Chunked DELETE (default 1000/batch) keeps lock durations bounded, mirror
// of sessions/handlers/cleanup.job.ts.

import { createEventStoreExecutor, type DbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  type AppContext,
  access,
  type ConfigKeyDefinition,
  createSystemConfig,
  createSystemUser,
  type JobContext,
  SYSTEM_TENANT_ID,
  SYSTEM_USER_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { fileRefEntity, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  isDraftStillStale,
  type StaleDraftRow,
  selectStaleDraftsBatch,
} from "../db/queries/cleanup.ts";
import { filterOwnedFileRefs } from "../db/queries/owned-file-refs.ts";
import { formDraftExecutor } from "../executor.ts";
import { collectDraftFileRefKeys, releaseDraftFileRefs } from "../release-file-refs.ts";

const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});

export const FORM_DRAFT_RETENTION_DAYS_CONFIG_KEY = "form-draft:config:retention-days";
export const FORM_DRAFT_DEFAULT_RETENTION_DAYS = 30;
const DEFAULT_BATCH_SIZE = 1000;

export const formDraftRetentionDaysConfig: ConfigKeyDefinition<"number"> = createSystemConfig(
  "number",
  {
    default: FORM_DRAFT_DEFAULT_RETENTION_DAYS,
    bounds: { min: 1 },
    write: access.systemAdmin,
    read: access.admin,
  },
);

function staleDraftTenantDb(db: DbConnection, tenantId: TenantId) {
  return createTenantDb({
    db,
    tenantId,
    mode: "system",
    reason: "stale-draft cleanup job removes drafts of each tenant, outside any request scope",
  });
}

async function releaseRowFileRefs(
  row: StaleDraftRow,
  release: {
    readonly db: DbConnection;
    readonly fileProviderResolver: AppContext["_fileProviderResolver"];
    readonly log: AppContext["log"];
  },
): Promise<void> {
  const { db, fileProviderResolver, log } = release;
  const keys = collectDraftFileRefKeys(row.draft);
  // skip: no FileRefs in this row's blob — nothing to release.
  if (keys.length === 0) return;
  if (!fileProviderResolver) {
    log?.warn?.(
      `[form-draft:cleanup] tenant=${row.tenantId} has ${keys.length} FileRef(s) but no _fileProviderResolver is wired — row will be deleted without releasing storage`,
    );
    // skip: no provider wired — cannot release storage; row deletion proceeds anyway.
    return;
  }

  const isCreateMode = row.draftKey.includes(":new:");
  const ownedRefs = await filterOwnedFileRefs(
    db,
    row.tenantId,
    row.ownerId,
    keys,
    row.insertedAt,
    isCreateMode,
  );
  const systemUser = createSystemUser(row.tenantId);
  const tenantDb = staleDraftTenantDb(db, row.tenantId);
  for (const ref of ownedRefs) {
    const forgetResult = await fileRefExecutor.forget({ id: ref.id }, systemUser, tenantDb);
    if (!forgetResult.isSuccess) {
      log?.warn?.(
        `[form-draft:cleanup] fileRef.forget failed for id=${ref.id} tenant=${row.tenantId}`,
      );
    }
  }
  try {
    const provider = await fileProviderResolver(row.tenantId);
    await releaseDraftFileRefs(
      ownedRefs.map((ref) => ref.storageKey),
      (key) => provider.delete(key),
      log,
    );
  } catch (err) {
    log?.warn?.(
      `[form-draft:cleanup] no file provider resolvable for tenant=${row.tenantId} — FileRefs NOT released (row still deleted): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

// A stale-drafts batch spans arbitrary tenants (this job sweeps the whole
// table under SYSTEM_TENANT_ID, not per-tenant) — group by tenant so each
// tenant's rows get deleted through a tenant-scoped db + system user, one
// event-store delete per row rather than a raw cross-tenant DELETE.
export function groupStaleDraftIdsByTenant(
  batch: readonly StaleDraftRow[],
): ReadonlyMap<TenantId, readonly string[]> {
  const grouped = new Map<TenantId, string[]>();
  for (const row of batch) {
    const ids = grouped.get(row.tenantId);
    if (ids) ids.push(row.id);
    else grouped.set(row.tenantId, [row.id]);
  }
  return grouped;
}

// Raw `DELETE FROM read_form_drafts` would bypass the event store entirely
// — a projection rebuild/replay has no `deleted` event to apply and the row
// resurrects, PII included. formDraftExecutor.delete() is the event-sourced
// path; it needs a tenant-scoped db + a SessionUser, so rows are grouped by
// tenant first (see groupStaleDraftIdsByTenant above).
export async function deleteStaleDraftsBatch(
  batch: readonly StaleDraftRow[],
  db: DbConnection,
  retentionDays: number,
  log: AppContext["log"],
): Promise<{
  readonly deletedRows: readonly StaleDraftRow[];
  readonly skippedCount: number;
  readonly deferredIds: readonly string[];
}> {
  const deletedRows: StaleDraftRow[] = [];
  const deferredIds: string[] = [];
  let skippedCount = 0;
  const byId = new Map(batch.map((row) => [row.id, row]));
  for (const [tenantId, ids] of groupStaleDraftIdsByTenant(batch)) {
    const systemUser = createSystemUser(tenantId);
    const tenantDb = staleDraftTenantDb(db, tenantId);
    for (const id of ids) {
      // skip: an unreadable blob hides its FileRefs; deleting now would orphan them, so the next run retries.
      if (byId.get(id)?.draftUnreadable) {
        log?.warn?.(
          `[form-draft:cleanup] draft id=${id} tenant=${tenantId} could not be decrypted — kept for the next run`,
        );
        deferredIds.push(id);
        continue;
      }
      // Race: user may have saved between select and here — skip if no longer stale.
      if (!(await isDraftStillStale(db, tenantId, id, retentionDays))) {
        skippedCount++;
        continue;
      }
      const result = await formDraftExecutor.delete({ id }, systemUser, tenantDb);
      if (result.isSuccess) {
        const row = byId.get(id);
        if (row) deletedRows.push(row);
      } else {
        log?.warn?.(
          `[form-draft:cleanup] failed to delete stale draft id=${id} tenant=${tenantId}: ${result.error.message}`,
        );
      }
    }
  }
  return { deletedRows, skippedCount, deferredIds };
}

async function resolveRetentionDays(ctx: JobContext, db: DbConnection): Promise<number> {
  const resolved = ctx.services.configResolver
    ? await ctx.services.configResolver.get(
        FORM_DRAFT_RETENTION_DAYS_CONFIG_KEY,
        formDraftRetentionDaysConfig,
        SYSTEM_TENANT_ID,
        SYSTEM_USER_ID,
        db,
      )
    : undefined;
  const isValidRetention = typeof resolved === "number" && resolved >= 1;
  // configResolver missing is the legitimate no-config case (r.optionalRequires,
  // see feature.ts) — nothing to warn about there. A resolver that IS wired but
  // returns something unusable means an admin set an invalid value.
  if (ctx.services.configResolver && !isValidRetention) {
    ctx.obs.log?.warn?.(
      `[form-draft:cleanup] configResolver returned invalid retention-days value=${String(resolved)} — falling back to default=${FORM_DRAFT_DEFAULT_RETENTION_DAYS}`,
    );
  }
  return isValidRetention ? resolved : FORM_DRAFT_DEFAULT_RETENTION_DAYS;
}

export async function cleanupDraftsJob(
  _payload: Record<string, unknown>,
  ctx: JobContext,
  db: DbConnection,
): Promise<void> {
  const retentionDays = await resolveRetentionDays(ctx, db);
  const fileProviderResolver = ctx.services._fileProviderResolver;

  let deleted = 0;
  const deferred = new Set<string>();
  while (true) {
    if (ctx.lifecycle.signal?.aborted) break;
    const batch = await selectStaleDraftsBatch(db, retentionDays, DEFAULT_BATCH_SIZE, [
      ...deferred,
    ]);
    if (batch.length === 0) break;

    // Rows span arbitrary tenants (this job sweeps the whole table under
    // SYSTEM_TENANT_ID, not per-tenant) — ctx.services.files is resolved for a single
    // tenant per job run and would be wrong here, so each row resolves its
    // own tenant's provider via _fileProviderResolver instead. Skipped
    // entirely for rows with no FileRefs in the blob, the common case.
    // Delete first (with staleness re-check), then release binaries from rows
    // that actually disappeared — never release a draft the user just saved.
    const { deletedRows, skippedCount, deferredIds } = await deleteStaleDraftsBatch(
      batch,
      db,
      retentionDays,
      ctx.obs.log,
    );
    for (const id of deferredIds) deferred.add(id);
    for (const row of deletedRows) {
      await releaseRowFileRefs(row, { db, fileProviderResolver, log: ctx.obs.log });
    }
    deleted += deletedRows.length;
    // A skipped row is no longer stale, so the next select drops it — a fully
    // skipped batch still makes progress. Only a batch with neither deletes nor
    // skips (all failed) would reselect the same rows forever.
    const progressed = deletedRows.length + skippedCount + deferredIds.length > 0;
    if (!progressed || batch.length < DEFAULT_BATCH_SIZE) break;
  }
  ctx.obs.log?.info?.(`[form-draft:cleanup] deleted=${deleted} retentionDays=${retentionDays}`);
}
