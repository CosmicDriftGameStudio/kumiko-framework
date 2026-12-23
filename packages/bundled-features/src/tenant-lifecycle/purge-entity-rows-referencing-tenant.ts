import { configuredPiiSubjectKms } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  type SchemaTable,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type EntityDefinition,
  type EntityId,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import {
  createEscapeHatchReporter,
  UNATTRIBUTED_ACTOR,
} from "@cosmicdrift/kumiko-framework/pipeline";
import {
  type BlockDeleteWindow,
  blockDeleteWindowsOfTenant,
  forgetRowAndEraseKeys,
} from "../data-retention/index.ts";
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
  return [...ctx.registry.getAllProjections().values()].flatMap((proj): TenantRefEntity[] => {
    if (proj.isImplicit !== true || typeof proj.source !== "string" || !proj.table) return [];
    const entity = ctx.registry.getEntity(proj.source);
    if (entity?.tenantRef === undefined) return [];
    return [{ entityName: proj.source, entity, table: proj.table, column: entity.tenantRef }];
  });
}

// Only rows whose owner's retention provably expired may go: a missing date or a missing reference
// column keeps the row. Without a blockDelete window for the entity nothing holds the row.
async function deletableRowIds(
  ctx: DestructionStageCtx,
  target: TenantRefEntity,
  ownerTenantId: TenantId,
  rowIds: readonly EntityId[],
  windows: ReadonlyMap<string, BlockDeleteWindow>,
): Promise<ReadonlySet<EntityId>> {
  const window = windows.get(target.entityName);
  if (!window) return new Set(rowIds);
  if (window.referenceField === null) return new Set();
  const expired = await selectMany<{ id: EntityId }>(
    ctx.db,
    target.table,
    {
      tenantId: ownerTenantId,
      id: { in: [...rowIds] },
      [window.referenceField]: { lt: window.cutoff },
    },
    { fields: ["id"] },
  );
  return new Set(expired.map((row) => row.id));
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

const FORGET_CAUSE = {
  requestPrefix: "tenant-lifecycle:destroy-tenant-ref",
  eraseReason: "tenant-destroy forgets entity rows referencing the tenant",
} as const;

// Returns how many of the rows were kept because their owner's retention duty may still hold them.
async function forgetRowsOfOwner(
  run: PurgeRun,
  target: TenantRefEntity,
  ownerTenantId: TenantId,
  ids: readonly EntityId[],
): Promise<{ forgotten: number; kept: number; expired: boolean }> {
  const { ctx } = run;
  const deletable = await deletableRowIds(
    ctx,
    target,
    ownerTenantId,
    ids,
    await windowsOfOwner(run, ownerTenantId),
  );
  const kept = ids.length - deletable.size;
  const user = createSystemUser(ownerTenantId);
  const executor = createEventStoreExecutor(target.table, target.entity, {
    entityName: target.entityName,
  });
  let forgotten = 0;
  for (const id of ids) {
    if (!deletable.has(id)) continue;
    // skip: the budget is spent, the stage is called again and finds the remaining rows
    if (Date.now() >= ctx.deadlineAt) return { forgotten, kept, expired: true };
    run.report("global-write", ENTITY_TENANT_REF_PURGE_REASON);
    const result = await forgetRowAndEraseKeys({
      db: ctx.db,
      executor,
      entity: target.entity,
      entityName: target.entityName,
      tenantId: ownerTenantId,
      systemUser: user,
      rowId: id,
      row: { id },
      kms: configuredPiiSubjectKms(),
      registry: ctx.registry,
      cause: FORGET_CAUSE,
      searchAdapter: ctx.searchAdapter,
    });
    if (!result.isSuccess) {
      throw new Error(
        `tenant-lifecycle: failed to forget ${target.entityName} row ${String(id)} referencing tenant ${ctx.tenantId}: ${result.error?.message ?? "unknown"}`,
      );
    }
    forgotten += 1;
  }
  return { forgotten, kept, expired: false };
}

type PurgeTally = { forgotten: number; kept: number };

// Returns false when the deadline ran out before the last row of this entity.
async function purgeTarget(
  run: PurgeRun,
  target: TenantRefEntity,
  tally: PurgeTally,
): Promise<boolean> {
  const { ctx } = run;
  let cursor: EntityId | undefined;
  for (;;) {
    const rows = await selectMany<{ id: EntityId; tenantId: TenantId }>(
      ctx.db,
      target.table,
      cursor === undefined
        ? { [target.column]: ctx.tenantId }
        : { [target.column]: ctx.tenantId, id: { gt: cursor } },
      { limit: PAGE_SIZE, orderBy: { col: "id" }, fields: ["id", "tenantId"] },
    );
    // skip: the cursor walked past the last row
    if (rows.length === 0) return true;
    cursor = rows[rows.length - 1]?.id;
    for (const [ownerTenantId, ownerRows] of Map.groupBy(rows, (row) => row.tenantId)) {
      const ids = ownerRows.map((row) => row.id);
      const done = await forgetRowsOfOwner(run, target, ownerTenantId, ids);
      tally.forgotten += done.forgotten;
      tally.kept += done.kept;
      if (done.expired) return false;
    }
  }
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
  const tally: PurgeTally = { forgotten: 0, kept: 0 };
  for (const target of targets) {
    if (!(await purgeTarget(run, target, tally))) return false;
  }
  const { forgotten, kept } = tally;
  if (forgotten > 0) ctx.log?.(`[tenant-lifecycle] forgot ${forgotten} entity rows via tenantRef`);
  if (kept > 0) {
    ctx.log?.(
      `[tenant-lifecycle] kept ${kept} tenantRef rows the retention of their owner may still hold`,
    );
  }
  return true;
}
