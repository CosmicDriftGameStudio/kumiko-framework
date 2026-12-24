// blockDelete rows of a tenant under destruction: the mandatory retention period outlives the account.
// The tenant-lifecycle destroy pipeline keeps those rows (anonymized) and parks the tenant until the
// retention cleanup has removed them.

import {
  createEventStoreExecutor,
  type DbRunner,
  type SchemaTable,
  selectMany,
  type WhereObject,
  WritePurposes,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type BlockDeleteWindow,
  createSystemUser,
  type EntityDefinition,
  type Registry,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { collectFileRefIds, planFileFields } from "../shared/index.ts";
import { computeCutoff, type Instant } from "./keep-for.ts";
import { resolveRetentionPolicyForTenant } from "./resolve-for-tenant.ts";
import { resolveTenantRetentionPreset } from "./resolve-tenant-preset.ts";
import { retentionKeepsRows } from "./resolver.ts";
import {
  anonymizeMatchingRows,
  DEFAULT_REFERENCE_FIELD,
  FRAMEWORK_REFERENCE_ALIAS,
  loadOverrideByEntity,
  resolveAnonymizeTargets,
} from "./run-retention-cleanup.ts";

const ANONYMIZE_PAGE_SIZE = 1000;

type ProjectionTable = SchemaTable;

type BlockDeleteEntity = {
  readonly entityName: string;
  readonly entity: EntityDefinition;
  readonly table: ProjectionTable;
  readonly referenceField: string;
  readonly cutoff: Instant;
};

type BlockDeleteCandidate = Omit<BlockDeleteEntity, "referenceField"> & {
  /** Null when no row can be dated: the policy names a column the table does not have, or the
   *  tenant's override is unreadable or lacks its duration or strategy with no blockDelete below it. */
  readonly referenceField: string | null;
  /** The dates come from the policy below an override nobody can read. */
  readonly isStandIn: boolean;
};

type TenantHoldArgs = {
  readonly db: DbRunner;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  readonly now: Instant;
};

async function collectBlockDeleteCandidates(args: TenantHoldArgs): Promise<BlockDeleteCandidate[]> {
  const { db, registry, tenantId, now } = args;
  const preloadedTenantPreset = await resolveTenantRetentionPreset({ db, registry, tenantId });
  const overrideByEntity = await loadOverrideByEntity(db, tenantId);
  const found: BlockDeleteCandidate[] = [];
  for (const proj of registry.getAllProjections().values()) {
    if (proj.isImplicit !== true || typeof proj.source !== "string" || !proj.table) continue;
    const entityName = proj.source;
    const entity = registry.getEntity(entityName);
    if (!entity) continue;
    const effective = await resolveRetentionPolicyForTenant({
      db,
      registry,
      tenantId,
      entityName,
      preloadedTenantPreset,
      preloadedOverride: overrideByEntity.get(entityName) ?? null,
    });
    if (!retentionKeepsRows(effective)) continue;
    // Rows of an entity without tenantId column cannot be attributed to this tenant.
    if (propertyOf(proj.table, "tenantId") === undefined) continue;
    const { policy } = effective;
    if (policy?.strategy !== "blockDelete") {
      found.push({
        entityName,
        entity,
        table: proj.table,
        referenceField: null,
        cutoff: now,
        isStandIn: true,
      });
      continue;
    }
    const declaredReference = policy.reference ?? DEFAULT_REFERENCE_FIELD;
    const referenceField = FRAMEWORK_REFERENCE_ALIAS[declaredReference] ?? declaredReference;
    found.push({
      entityName,
      entity,
      table: proj.table,
      referenceField: propertyOf(proj.table, referenceField) === undefined ? null : referenceField,
      cutoff: computeCutoff(policy.keepFor, now),
      isStandIn: effective.source === "override-incomplete",
    });
  }
  return found;
}

// Only rows with a known end can hold a destruction back, anything else would park the tenant forever.
// So a policy naming a missing column and an unusable override without a blockDelete below it are skipped.
async function collectBlockDeleteEntities(args: TenantHoldArgs): Promise<BlockDeleteEntity[]> {
  const datable: BlockDeleteEntity[] = [];
  for (const candidate of await collectBlockDeleteCandidates(args)) {
    if (candidate.referenceField !== null) {
      datable.push({ ...candidate, referenceField: candidate.referenceField });
    }
  }
  return datable;
}

async function hasAnyRow(
  db: DbRunner,
  table: ProjectionTable,
  where: WhereObject,
): Promise<boolean> {
  return (await selectMany(db, table, where, { limit: 1 })).length > 0;
}

/** True while the tenant still owns rows in an entity whose resolved policy is blockDelete. */
export async function tenantHasBlockDeleteRows(args: TenantHoldArgs): Promise<boolean> {
  for (const held of await collectBlockDeleteEntities(args)) {
    if (await hasAnyRow(args.db, held.table, { tenantId: args.tenantId })) return true;
  }
  return false;
}

export type { BlockDeleteWindow };

/** Per entity the owner keeps under blockDelete: only rows whose referenceField is < cutoff may be deleted. */
export async function blockDeleteWindowsOfTenant(
  args: TenantHoldArgs,
): Promise<ReadonlyMap<string, BlockDeleteWindow>> {
  return new Map(
    (await collectBlockDeleteCandidates(args)).map(
      (held) =>
        [
          held.entityName,
          { referenceField: held.isStandIn ? null : held.referenceField, cutoff: held.cutoff },
        ] as const,
    ),
  );
}

export type DestructionHold = {
  readonly entityNames: ReadonlySet<string>;
  /** fileRefs the held rows point at: their rows and bytes must outlive the destruction too. */
  readonly fileRefIds: ReadonlySet<string>;
};

async function collectHeldRowFileRefIds(
  args: TenantHoldArgs,
  held: BlockDeleteEntity,
  into: Set<string>,
): Promise<void> {
  const plan = planFileFields(held.entity.fields);
  // skip: an entity without file fields cannot point at a fileRef
  if (plan.singleFields.length === 0 && plan.multiFields.length === 0) return;
  let cursor: string | undefined;
  for (;;) {
    const where: WhereObject =
      cursor === undefined
        ? { tenantId: args.tenantId }
        : { tenantId: args.tenantId, id: { gt: cursor } };
    const rows = await selectMany<Record<string, unknown>>(args.db, held.table, where, {
      limit: ANONYMIZE_PAGE_SIZE,
      orderBy: { col: "id" },
    });
    // skip: the cursor walked past the last held row
    if (rows.length === 0) return;
    for (const row of rows) {
      for (const id of await collectFileRefIds(
        args.db,
        args.tenantId,
        held.entityName,
        row,
        plan,
      )) {
        into.add(id);
      }
    }
    cursor = String(rows[rows.length - 1]?.["id"]);
  }
}

/**
 * Entities of the tenant with at least one blockDelete row still inside keepFor. All tenant rows of
 * those entities get their personal fields anonymized (idempotent: already anonymized rows emit no
 * event) and stay; the caller must not delete them, nor the fileRefs they point at.
 */
export async function holdBlockDeleteRowsForDestruction(
  args: TenantHoldArgs,
): Promise<DestructionHold> {
  const heldEntityNames = new Set<string>();
  const heldFileRefIds = new Set<string>();
  const systemUser = createSystemUser(args.tenantId);
  const tdb = createTenantDb({
    db: args.db,
    tenantId: args.tenantId,
    mode: "system",
    reason: "tenant destruction anonymizes retention-held rows of the tenant being destroyed",
  });
  for (const candidate of await collectBlockDeleteEntities(args)) {
    const { entityName, entity, table } = candidate;
    const stillInsideKeepFor = await hasAnyRow(args.db, table, {
      tenantId: args.tenantId,
      [candidate.referenceField]: { gte: candidate.cutoff },
    });
    if (!stillInsideKeepFor) continue;
    heldEntityNames.add(entityName);
    await collectHeldRowFileRefIds(args, candidate, heldFileRefIds);
    const targets = await resolveAnonymizeTargets(entity.fields);
    if (!targets) continue;
    const executor = createEventStoreExecutor(table, entity, { entityName });
    // Every page restarts at the first row, so a row that is anonymized twice means the update does
    // not converge (the loop would never see a short page).
    const anonymizedIds = new Set<string>();
    let updated = ANONYMIZE_PAGE_SIZE;
    while (updated === ANONYMIZE_PAGE_SIZE) {
      updated = await anonymizeMatchingRows(
        args.db,
        table,
        { tenantId: args.tenantId },
        ANONYMIZE_PAGE_SIZE,
        targets,
        async (id, changes) => {
          if (anonymizedIds.has(String(id))) {
            throw new Error(
              `data-retention: anonymizing held ${entityName} row ${String(id)} does not converge, the anonymized value differs from the stored one`,
            );
          }
          anonymizedIds.add(String(id));
          const result = await executor.update({ id, changes }, systemUser, tdb, {
            skipOptimisticLock: true,
            // All rows of a held entity are anonymized; not_found for a deleted one would fail the destruction.
            includeDeleted: true,
            writePurpose: WritePurposes.retention,
          });
          if (!result.isSuccess) {
            throw new Error(
              `data-retention: failed to anonymize held ${entityName} row ${String(id)}: ${result.error.message}`,
            );
          }
          return result;
        },
      );
    }
  }
  return { entityNames: heldEntityNames, fileRefIds: heldFileRefIds };
}
