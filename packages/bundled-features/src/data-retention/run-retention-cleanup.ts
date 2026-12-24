// Retention-Cleanup-Runner — pure function, called by the retention-cleanup cron
// for each fan-out tenant.
//
// Iterates all implicit entity projections, resolves the effective retention
// policy per entity (3-layer resolver, see resolver.ts), and applies the
// strategy to rows whose reference timestamp is older than the keepFor cutoff:
//
//   - hardDelete  → executor.forget per row (event → rebuild-safe hard purge).
//                   Entities with file/image/files/images fields: bytes first
//                   (incl. derivatives), then the fileRef row(s), then the row;
//                   shared fileRefs (other owner, other row of the same table)
//                   stay untouched.
//   - softDelete  → executor.delete per row (event → rebuild-safe soft-delete),
//                   only on not-yet-deleted rows (isDeleted:false filter)
//   - anonymize   → executor.update per row with the values of the per-field
//                   anonymize functions; row remains (fields.ts contract)
//   - blockDelete → untouched during keepFor (retention requirement;
//                   user-forget triggers anonymize). AFTER expiration, the
//                   anonymize functions run — business data remains, the person-
//                   identifying link is removed (see fields.ts).
//
// Via the executor instead of batch-deleteMany/updateMany: an eventless batch write
// to the (erased) projection table is wiped/resurrected during a projection rebuild.
// Cost: N events per cleanup instead of one batch statement (per-row ceiling, with
// a batch-event variant later).
//
// **Stricter than soft-delete-cleanup:** this cron hard-deletes LIVE rows
// (keyed on reference, default createdAt), not already-soft-deleted ones.
// Therefore the column-existence check comes before every WHERE — a missing/mistyped
// reference column would otherwise produce a malformed/all-matching WHERE and
// delete everything.
//
// **anonymize idempotence without a marker column:** the anonymize functions are
// row-independent (`() => unknown`) — evaluated once per entity, they produce
// the target values. A row that already carries them is skipped, so the
// daily rerun appends zero events. The WHERE continues to match anonymized
// rows (reference remains old), hence id-cursor paging instead of a single
// page — otherwise completed rows clog the batchLimit window.

import {
  configuredPiiSubjectKms,
  isPiiCiphertext,
  type KmsAdapter,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  type DbRunner,
  type SchemaTable,
  selectMany,
  type WhereObject,
  WritePurposes,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type EntityId,
  entityHasAnonymizableSubjectField,
  isUnchangedValue,
  type ProjectionDefinition,
  type Registry,
  type RetentionDef,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { collectSingleFileHolders, type FileContext } from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { SearchAdapter } from "@cosmicdrift/kumiko-framework/search";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { decryptStoredPii } from "../shared/index.ts";
import { anonymizeRowAndEraseOwnKeys } from "./anonymize-row.ts";
import {
  countSucceededRows,
  createTimeBudget,
  type EntitySweep,
  purgeMatchingRows,
  type TimeBudget,
  UNLIMITED_TIME_BUDGET,
} from "./entity-sweep.ts";
import { hardDeleteMatchingRows } from "./hard-delete-rows.ts";
import { computeCutoff, type Instant } from "./keep-for.ts";
import type { RetentionPresetKey } from "./presets.ts";
import { resolveRetentionPolicyForTenant } from "./resolve-for-tenant.ts";
import { tenantRetentionOverrideTable } from "./schema/tenant-retention-override.ts";

const DEFAULT_BATCH_LIMIT = 1000;
export const DEFAULT_REFERENCE_FIELD = "createdAt";

// The boot validator (boot-validator/pii-retention.ts FRAMEWORK_TIMESTAMP_FIELDS)
// permits these aliases as retention.reference even when they are not declared in
// entity.fields, but the physical columns use different names
// (table-builder.ts: inserted_at/modified_at). Map them to the actual entity field
// during cleanup; otherwise the column existence check below would cause the cron
// to do nothing silently. deletedAt/lastSeenAt are real fields (softDelete and
// session respectively) and need no translation.
// modifiedAt is empty until a row's first change, so reference "updatedAt" never expires untouched rows.
export const FRAMEWORK_REFERENCE_ALIAS: Readonly<Record<string, string>> = {
  createdAt: "insertedAt",
  updatedAt: "modifiedAt",
};

export interface RunRetentionCleanupArgs {
  readonly db: DbRunner;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  /** Layer-2 preset from resolveTenantRetentionPreset, resolved once per tenant
   *  by the caller rather than per entity here. null = layers 1 and 3 only. */
  readonly preloadedTenantPreset: RetentionPresetKey | null;
  /** Injected so tests pin time without mocking the date (pattern keep-for.ts). */
  readonly now: Instant;
  /** Measures the per-entity time budget; `now` stays fixed for the whole run. */
  readonly clock?: () => Instant;
  readonly batchLimit?: number;
  /** Tenant is being destroyed and only kept alive by its blockDelete rows: expired ones are
   *  deleted instead of anonymized. */
  readonly purgeExpiredBlockDelete?: boolean;
  /** Storage access for hardDelete entities with file/image/files/images fields.
   *  Missing while fileRefs are due → the row stays (skipped "missing_file_storage"),
   *  fail-closed instead of orphaning bytes. */
  readonly files?: FileContext;
  /** KMS for erasing a hardDeleted row's own subject key. Defaults
   *  to configuredPiiSubjectKms() (same fallback as run-forget-cleanup.ts);
   *  undefined/no-KMS-configured skips erasure entirely — the row is still
   *  hard-deleted, only crypto-shredding of its DEK is not attempted. */
  readonly kms?: KmsAdapter;
  /** Search index the hard-deleted rows' documents are removed from; without it they stay indexed. */
  readonly searchAdapter?: SearchAdapter;
}

export interface RetentionCleanupSkip {
  readonly entityName: string;
  readonly reason:
    | "missing_reference_column"
    | "missing_softdelete_columns"
    | "missing_anonymize_fields"
    | "record_key_field_without_anonymize"
    | "override_incomplete"
    | "missing_file_storage"
    | "file_delete_failed"
    | "anonymize_failed"
    | "hard_delete_failed"
    | "time_budget_exhausted";
}

export interface RunRetentionCleanupResult {
  readonly hardDeleted: number;
  readonly softDeleted: number;
  /** Rows whose anonymize field functions were applied (anonymize + expired blockDelete). */
  readonly anonymized: number;
  /**
   * Anomalies where the policy references a missing table column or anonymize has no anonymize
   * fields, and entities with rows that failed or were not reached within the time budget and stay
   * readable until a later run.
   */
  readonly skipped: readonly RetentionCleanupSkip[];
}

// PiiAnnotations.anonymize — structural view, avoids reaching into the
// engine's field-type internals from here.
type AnonymizeCapableField = { readonly anonymize?: () => unknown | Promise<unknown> };

// Evaluate the entity's per-field anonymize functions ONCE — they are
// row-independent by signature, so the result doubles as the idempotency
// probe: a row already carrying these values needs no event.
export async function resolveAnonymizeTargets(
  fields: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown> | null> {
  const targets: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(fields)) {
    const annot = field as AnonymizeCapableField; // @cast-boundary schema-walk
    if (typeof annot.anonymize === "function") targets[name] = await annot.anonymize();
  }
  return Object.keys(targets).length > 0 ? targets : null;
}

// Encrypted PII is stored as ciphertext, so the diff has to compare the decrypted value. An erased
// subject key reads back as the sentinel and counts as anonymized already; such a field must not be
// written again, the write would end in subjectErasedConflict.
async function pendingAnonymizeChanges(
  row: Record<string, unknown>,
  targets: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const changes: Record<string, unknown> = {};
  for (const [field, target] of Object.entries(targets)) {
    const stored = row[field];
    const current = isPiiCiphertext(stored)
      ? await decryptStoredPii(stored, field, "retention-anonymize")
      : stored;
    if (current !== PII_ERASED_SENTINEL && !sameAnonymizedValue(current, target)) {
      changes[field] = target;
    }
  }
  return changes;
}

// Objects and arrays (JSON fields) are never identical by reference, so they compare by content;
// jsonb returns keys in its own order, so the comparison must not depend on key order.
export function sameAnonymizedValue(current: unknown, target: unknown): boolean {
  if (current === target) return true;
  if (typeof target !== "object" || target === null) return false;
  return isUnchangedValue(current, target);
}

// Anonymize every matching row via the executor (event → rebuild-safe).
// id-Cursor-paged because the where keeps matching already-anonymized rows;
// the diff-check keeps the daily re-run event-free. batchLimit bounds the
// UPDATES per run, not the scan.
// ponytail: scans all past-cutoff rows per run — add an anonymized-marker
// column if a hot entity accumulates millions of held rows.
export async function anonymizeMatchingRows(
  db: DbRunner,
  table: SchemaTable,
  where: WhereObject,
  batchLimit: number,
  targets: Record<string, unknown>,
  op: (
    id: EntityId,
    changes: Record<string, unknown>,
    row: Record<string, unknown>,
  ) => Promise<{ readonly isSuccess: boolean }>,
  // Unlimited unless the caller can live with a partial pass; tenant destruction cannot.
  budget: TimeBudget = UNLIMITED_TIME_BUDGET,
): Promise<number> {
  return countSucceededRows<Record<string, unknown>>(
    { db, table, where, batchLimit, budget },
    (row) => row["id"] as EntityId, // @cast-boundary db-row
    async (rowId, row) => {
      const changes = await pendingAnonymizeChanges(row, targets);
      if (Object.keys(changes).length === 0) return undefined;
      return budget.run(() => op(rowId, changes, row));
    },
  );
}

export async function loadOverrideByEntity(
  db: DbRunner,
  tenantId: TenantId,
): Promise<ReadonlyMap<string, { config: string | null }>> {
  const overrideRows = await selectMany<{ entityName: string; config: string | null }>(
    db,
    tenantRetentionOverrideTable,
    { tenantId },
  );
  return new Map(overrideRows.map((r) => [r.entityName, { config: r.config }]));
}

type CleanupRun = {
  readonly args: RunRetentionCleanupArgs;
  // Everything of an EntitySweep that stays the same across entities.
  readonly shared: Omit<EntitySweep, "table" | "entity" | "entityName" | "budget">;
  readonly overrideByEntity: Awaited<ReturnType<typeof loadOverrideByEntity>>;
  readonly clock: () => Instant;
  readonly counts: { hardDeleted: number; softDeleted: number; anonymized: number };
};

async function softDeleteMatchingRows(sweep: EntitySweep, where: WhereObject): Promise<number> {
  const { db, table, entity, entityName, systemUser, tdb, batchLimit, budget } = sweep;
  if (
    propertyOf(table, "isDeleted") === undefined ||
    propertyOf(table, "deletedAt") === undefined
  ) {
    sweep.skipped.push({ entityName, reason: "missing_softdelete_columns" });
    return 0;
  }
  const executor = createEventStoreExecutor(table, entity, { entityName });
  return purgeMatchingRows(
    { db, table, where: { ...where, isDeleted: false }, batchLimit, budget },
    (id) => executor.delete({ id }, systemUser, tdb, { writePurpose: WritePurposes.retention }),
  );
}

// A row whose reference was never set has no running keepFor, so it would block the release forever.
async function purgeExpiredHeldRows(
  sweep: EntitySweep,
  where: WhereObject,
  referenceField: string,
): Promise<number> {
  let hardDeleted = 0;
  for (const expired of [where, { ...where, [referenceField]: null }]) {
    hardDeleted += await hardDeleteMatchingRows(sweep, expired, true);
  }
  return hardDeleted;
}

async function anonymizeExpiredRows(
  sweep: EntitySweep,
  where: WhereObject,
  strategy: "anonymize" | "blockDelete",
): Promise<number> {
  const { db, table, entity, entityName, batchLimit, budget } = sweep;
  const targets = await resolveAnonymizeTargets(entity.fields);
  if (!targets) {
    // blockDelete without anonymize fields is a pure hold only while the
    // entity has no field that CAN carry anonymize: a subjectRef-only
    // person link outlives the hold and is cut by the user-data forget
    // hook. A personal field lacking its anonymize function would stay
    // stored past the hold, so that case is still reported.
    if (strategy === "anonymize" || entityHasAnonymizableSubjectField(entity.fields)) {
      sweep.skipped.push({ entityName, reason: "missing_anonymize_fields" });
    }
    return 0;
  }
  const executor = createEventStoreExecutor(table, entity, { entityName });
  return anonymizeMatchingRows(
    db,
    table,
    where,
    batchLimit,
    targets,
    (rowId, changes, row) =>
      anonymizeRowAndEraseOwnKeys(sweep, executor, targets, rowId, changes, row),
    budget,
  );
}

async function sweepProjection(run: CleanupRun, proj: ProjectionDefinition): Promise<void> {
  // Only implicit entity projections with a table; custom projections and unmanaged tables (sessions) are excluded.
  if (proj.isImplicit !== true || typeof proj.source !== "string" || !proj.table) return;
  const entityName = proj.source;
  const { db, registry, tenantId, preloadedTenantPreset, now } = run.args;

  const { policy, source } = await resolveRetentionPolicyForTenant({
    db,
    registry,
    tenantId,
    entityName,
    preloadedTenantPreset,
    preloadedOverride: run.overrideByEntity.get(entityName) ?? null,
  });
  // The policy below an unusable override deletes nothing, except for a parked tenant: only its
  // blockDelete can end the hold, and the override itself goes with the tenant.
  const endsDestructionHold =
    run.args.purgeExpiredBlockDelete === true && policy?.strategy === "blockDelete";
  if (source === "override-incomplete" && !endsDestructionHold) {
    run.shared.skipped.push({ entityName, reason: "override_incomplete" });
    return;
  }
  if (!policy) return;
  const entity = registry.getEntity(entityName);
  if (!entity) return;

  const declaredReference = policy.reference ?? DEFAULT_REFERENCE_FIELD;
  const referenceField = FRAMEWORK_REFERENCE_ALIAS[declaredReference] ?? declaredReference;
  if (propertyOf(proj.table, referenceField) === undefined) {
    run.shared.skipped.push({ entityName, reason: "missing_reference_column" });
    return;
  }

  const where: WhereObject = { [referenceField]: { lt: computeCutoff(policy.keepFor, now) } };
  // Apply tenant scoping only when the table has a tenantId column, as in
  // soft-delete-cleanup. Without this filter, one tenant could affect another
  // tenant's rows.
  if (propertyOf(proj.table, "tenantId") !== undefined) {
    where["tenantId"] = tenantId;
  }

  const budget = createTimeBudget(run.clock);
  const sweep: EntitySweep = { ...run.shared, table: proj.table, entity, entityName, budget };
  await applyStrategy(run, sweep, policy.strategy, where, referenceField);
  if (budget.wasCutShort()) sweep.skipped.push({ entityName, reason: "time_budget_exhausted" });
}

async function applyStrategy(
  { args, counts }: CleanupRun,
  sweep: EntitySweep,
  strategy: RetentionDef["strategy"],
  where: WhereObject,
  referenceField: string,
): Promise<void> {
  switch (strategy) {
    case "hardDelete":
      counts.hardDeleted += await hardDeleteMatchingRows(sweep, where, false);
      break;
    case "softDelete":
      counts.softDeleted += await softDeleteMatchingRows(sweep, where);
      break;
    // blockDelete = Legal-Hold: rows stay untouched during keepFor (the
    // cutoff-WHERE guarantees that), user-forget anonymizes instead of
    // deleting (run-forget-cleanup maps blockDelete → anonymize). AFTER the
    // hold expires the anonymize-field functions run — business data stays,
    // the person link goes (fields.ts contract). Same executor path as the
    // anonymize strategy, so both cases share it.
    case "anonymize":
    case "blockDelete":
      // A tenant held in destroyHeld has its expired blockDelete rows removed for good;
      // anonymizing them would keep the account's data stored for nothing.
      if (strategy === "blockDelete" && args.purgeExpiredBlockDelete === true) {
        counts.hardDeleted += await purgeExpiredHeldRows(sweep, where, referenceField);
        break;
      }
      counts.anonymized += await anonymizeExpiredRows(sweep, where, strategy);
  }
}

export async function runRetentionCleanup(
  args: RunRetentionCleanupArgs,
): Promise<RunRetentionCleanupResult> {
  const { db, registry, tenantId } = args;
  const batchLimit = args.batchLimit ?? DEFAULT_BATCH_LIMIT;
  const clock = args.clock ?? (() => getTemporal().Now.instant());
  const kms = args.kms ?? configuredPiiSubjectKms();

  const counts = { hardDeleted: 0, softDeleted: 0, anonymized: 0 };
  const skipped: RetentionCleanupSkip[] = [];

  // Retention writes go through the executor (events) so a projection rebuild
  // replays the cleanup — a batch deleteMany/updateMany on the (erased)
  // projection table is eventless and gets wiped/resurrected on rebuild.
  // The cron acts as the system actor; the WHERE already tenant-scopes, so a
  // system-mode TenantDb (no extra filter) is correct.
  // ponytail: per-row events, one batchLimit-sized page per entity per run —
  // the daily cron converges (hardDelete removes rows, softDelete's isDeleted
  // filter shrinks the set). A single batched forget/delete event is a follow-up.
  const systemUser = createSystemUser(tenantId);
  const tdb = createTenantDb({
    db,
    tenantId,
    mode: "system",
    reason: "retention sweep forgets rows of the tenant being swept, outside any request scope",
  });
  const fileHolders = collectSingleFileHolders(registry);

  // Pre-load every override row for this tenant ONCE — N entities × M
  // tenants would otherwise mean one fetchOne per entity per tenant, even
  // though the whole set for a tenant is a single small, indexed read.
  const overrideByEntity = await loadOverrideByEntity(db, tenantId);

  const run: CleanupRun = {
    args,
    clock,
    counts,
    overrideByEntity,
    shared: {
      db,
      registry,
      tenantId,
      systemUser,
      tdb,
      kms,
      files: args.files,
      searchAdapter: args.searchAdapter,
      fileHolders,
      skipped,
      batchLimit,
    },
  };

  for (const proj of registry.getAllProjections().values()) {
    await sweepProjection(run, proj);
  }

  return { ...counts, skipped };
}
