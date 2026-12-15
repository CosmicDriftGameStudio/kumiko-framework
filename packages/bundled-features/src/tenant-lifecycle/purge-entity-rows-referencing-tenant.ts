import {
  configuredPiiSubjectKms,
  isRecordKeyedField,
  isSelfPiiField,
  type SubjectId,
  subjectIdToKey,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  type SchemaTable,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type EntityDefinition,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { deleteSnapshotsReachingSubject } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import {
  createEscapeHatchReporter,
  UNATTRIBUTED_ACTOR,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { purgeSearchDocumentsForSubject } from "@cosmicdrift/kumiko-framework/search";
import { type BlockDeleteWindow, blockDeleteWindowsOfTenant } from "../data-retention/index.ts";
import type { DestructionStageCtx } from "./stages.ts";

const PAGE_SIZE = 500;

const ENTITY_TENANT_REF_PURGE_REASON =
  "tenant-destroy forgets rows of another tenant that reference the destroyed tenant through the entity tenantRef";

type TenantRefEntity = {
  readonly entityName: string;
  readonly entity: EntityDefinition;
  readonly table: SchemaTable;
  readonly column: string;
};

function tenantRefEntitiesOf(ctx: DestructionStageCtx): readonly TenantRefEntity[] {
  const found: TenantRefEntity[] = [];
  for (const proj of ctx.registry.getAllProjections().values()) {
    if (proj.isImplicit !== true || typeof proj.source !== "string" || !proj.table) continue;
    const entity = ctx.registry.getEntity(proj.source);
    if (entity?.tenantRef === undefined) continue;
    found.push({
      entityName: proj.source,
      entity,
      table: proj.table,
      column: entity.tenantRef,
    });
  }
  return found;
}

// The forget event hides nothing of the OLD events: their ciphertext stays readable while its key
// lives. So the keys that die with the row (user:<id>, record:<entity>:<id>) are erased too, before
// the forget, because afterwards the row id is gone and a crashed run could not find the keys again.
async function eraseRowKeys(
  ctx: DestructionStageCtx,
  target: TenantRefEntity,
  rowId: string,
): Promise<void> {
  const kms = configuredPiiSubjectKms();
  // skip: KMS optional, same as the subject-keys stage
  if (!kms) return;
  const fields = Object.values(target.entity.fields);
  const subjects: SubjectId[] = [];
  if (fields.some((field) => isSelfPiiField(field))) subjects.push({ kind: "user", userId: rowId });
  if (fields.some((field) => isRecordKeyedField(field))) {
    subjects.push({ kind: "record", entity: target.entityName, id: rowId });
  }
  for (const subject of subjects) {
    await kms.eraseKey(subject, {
      requestId: `tenant-lifecycle:destroy:${ctx.tenantId}`,
      eraseReason: "tenant-destroy forgets entity rows referencing the tenant",
    });
    await deleteSnapshotsReachingSubject(ctx.db, subjectIdToKey(subject));
    if (ctx.searchAdapter) {
      await purgeSearchDocumentsForSubject(
        ctx.db,
        ctx.registry.features,
        ctx.searchAdapter,
        subjectIdToKey(subject),
        subject,
      );
    }
  }
}

async function heldRowIds(
  ctx: DestructionStageCtx,
  target: TenantRefEntity,
  ownerTenantId: TenantId,
  rowIds: readonly string[],
  windows: ReadonlyMap<string, BlockDeleteWindow>,
): Promise<ReadonlySet<string>> {
  const window = windows.get(target.entityName);
  if (!window) return new Set();
  const held = await selectMany<{ id: string }>(
    ctx.db,
    target.table,
    {
      tenantId: ownerTenantId,
      id: { in: [...rowIds] },
      [window.referenceField]: { gte: window.cutoff },
    },
    { fields: ["id"] },
  );
  return new Set(held.map((row) => row.id));
}

type PurgeRun = {
  readonly ctx: DestructionStageCtx;
  readonly report: ReturnType<typeof createEscapeHatchReporter>;
  readonly windowsByOwner: Map<TenantId, ReadonlyMap<string, BlockDeleteWindow>>;
};

async function windowsOfOwner(
  run: PurgeRun,
  ownerTenantId: TenantId,
): Promise<ReadonlyMap<string, BlockDeleteWindow>> {
  const known = run.windowsByOwner.get(ownerTenantId);
  if (known) return known;
  const { ctx } = run;
  const windows = ctx.registry.features.has("data-retention")
    ? await blockDeleteWindowsOfTenant({
        db: ctx.db,
        registry: ctx.registry,
        tenantId: ownerTenantId,
        now: ctx.now,
      })
    : new Map<string, BlockDeleteWindow>();
  run.windowsByOwner.set(ownerTenantId, windows);
  return windows;
}

// Returns how many of the rows were kept because their owner's retention duty still holds them.
async function forgetRowsOfOwner(
  run: PurgeRun,
  target: TenantRefEntity,
  ownerTenantId: TenantId,
  ids: readonly string[],
): Promise<{ forgotten: number; kept: number; expired: boolean }> {
  const { ctx } = run;
  const held = await heldRowIds(
    ctx,
    target,
    ownerTenantId,
    ids,
    await windowsOfOwner(run, ownerTenantId),
  );
  const ownerDb = createTenantDb({
    db: ctx.db,
    tenantId: ownerTenantId,
    mode: "system",
    reason:
      "tenant-destroy forgets rows of another tenant that reference the destroyed tenant through the entity tenantRef",
  });
  const user = createSystemUser(ownerTenantId);
  const executor = createEventStoreExecutor(target.table, target.entity, {
    entityName: target.entityName,
  });
  let forgotten = 0;
  for (const id of ids) {
    if (held.has(id)) continue;
    // skip: the budget is spent, the stage is called again and finds the remaining rows
    if (Date.now() >= ctx.deadlineAt) return { forgotten, kept: held.size, expired: true };
    run.report("global-write", ENTITY_TENANT_REF_PURGE_REASON);
    await eraseRowKeys(ctx, target, id);
    const result = await executor.forget({ id }, user, ownerDb);
    if (!result.isSuccess) {
      throw new Error(
        `tenant-lifecycle: failed to forget ${target.entityName} row ${id} referencing tenant ${ctx.tenantId}: ${result.error.message}`,
      );
    }
    forgotten += 1;
  }
  return { forgotten, kept: held.size, expired: false };
}

// Rows of another tenant that carry a blockDelete keepFor duty stay untouched: the retention duty
// of the owner wins over the destruction of the tenant they are about. Idempotent: forgotten rows
// are gone on the next run. Returns false when the deadline ran out before the last row.
export async function purgeEntityRowsReferencingTenant(ctx: DestructionStageCtx): Promise<boolean> {
  const targets = tenantRefEntitiesOf(ctx);
  if (targets.length === 0) return true;
  const run: PurgeRun = {
    ctx,
    windowsByOwner: new Map(),
    report: createEscapeHatchReporter({
      handler: "tenant-lifecycle:tenant-ref-entity",
      tenantId: ctx.tenantId,
      actor: ctx.actor ?? UNATTRIBUTED_ACTOR,
      sink: ctx.escapeHatchAuditSink,
      log: ctx.escapeHatchAuditLog ?? createFallbackLogger("tenant-lifecycle"),
    }),
  };
  let forgotten = 0;
  let kept = 0;
  for (const target of targets) {
    let cursor: string | undefined;
    for (;;) {
      const rows = await selectMany<{ id: string; tenantId: TenantId }>(
        ctx.db,
        target.table,
        cursor === undefined
          ? { [target.column]: ctx.tenantId }
          : { [target.column]: ctx.tenantId, id: { gt: cursor } },
        { limit: PAGE_SIZE, orderBy: { col: "id" }, fields: ["id", "tenantId"] },
      );
      // skip: the cursor walked past the last row
      if (rows.length === 0) break;
      cursor = rows[rows.length - 1]?.id;
      const idsByOwner = new Map<TenantId, string[]>();
      for (const row of rows) {
        idsByOwner.set(row.tenantId, [...(idsByOwner.get(row.tenantId) ?? []), row.id]);
      }
      for (const [ownerTenantId, ids] of idsByOwner) {
        const done = await forgetRowsOfOwner(run, target, ownerTenantId, ids);
        forgotten += done.forgotten;
        kept += done.kept;
        if (done.expired) return false;
      }
    }
  }
  if (forgotten > 0) ctx.log?.(`[tenant-lifecycle] forgot ${forgotten} entity rows via tenantRef`);
  if (kept > 0) {
    ctx.log?.(`[tenant-lifecycle] kept ${kept} tenantRef rows inside a blockDelete keepFor`);
  }
  return true;
}
