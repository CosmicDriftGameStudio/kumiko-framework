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
//                   identifying link is removed (fields.ts:44-47).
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
  collectPiiSubjectFields,
  configuredPiiSubjectKms,
  isPiiCiphertext,
  isRecordKeyedField,
  isSelfPiiField,
  type KmsAdapter,
  PII_ERASED_SENTINEL,
  resolveSubjectForField,
  type SubjectId,
  subjectIdToKey,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  type DbRunner,
  nullBlindIndexesForSubject,
  type SchemaTable,
  selectMany,
  type TenantDb,
  type WhereObject,
  WritePurposes,
} from "@cosmicdrift/kumiko-framework/db";
import { deleteFileRefBytes } from "@cosmicdrift/kumiko-framework/derivatives";
import {
  createSystemUser,
  type EntityDefinition,
  type EntityId,
  entityHasAnonymizableSubjectField,
  isUnchangedValue,
  type Registry,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import {
  deleteSnapshotsOfAggregate,
  deleteSnapshotsReachingSubject,
} from "@cosmicdrift/kumiko-framework/event-store";
import {
  collectSingleFileHolders,
  type FileContext,
  fileRefEntity,
  fileRefsTable,
  planFileFields,
  purgeRowFileRefs,
  rebindFileRef,
  type SingleFileHolder,
} from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import {
  purgeSearchDocumentsForSubject,
  type SearchAdapter,
} from "@cosmicdrift/kumiko-framework/search";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { decryptStoredPii, errorKindOf, runInSubTransaction } from "../shared/index.ts";
import { eraseNotesOfDeletedRow } from "./erase-notes-of-deleted-row.ts";
import { computeCutoff, type Instant } from "./keep-for.ts";
import type { RetentionPresetKey } from "./presets.ts";
import { resolveRetentionPolicyForTenant } from "./resolve-for-tenant.ts";
import { tenantRetentionOverrideTable } from "./schema/tenant-retention-override.ts";

const log = createFallbackLogger("data-retention");

const DEFAULT_BATCH_LIMIT = 1000;
// batchLimit counts successes, so rows that keep failing are paged past. This bounds the time one
// entity may spend in row operations, so a slow failing backend cannot keep a run busy for hours.
const ENTITY_TIME_BUDGET_MS = 60_000;

type TimeBudget = {
  /** Returns undefined without starting the work once the budget is spent. */
  readonly run: <T>(work: () => Promise<T>) => Promise<T | undefined>;
  readonly wasCutShort: () => boolean;
};

const UNLIMITED_TIME_BUDGET: TimeBudget = {
  run: (work) => work(),
  wasCutShort: () => false,
};

// Only the row operations are charged, not the scan: a long scan over already-anonymized rows must
// not use up the budget before the first pending row is reached.
function createTimeBudget(clock: () => Instant): TimeBudget {
  let spentMs = 0;
  let cutShort = false;
  return {
    async run(work) {
      if (spentMs >= ENTITY_TIME_BUDGET_MS) {
        cutShort = true;
        return undefined;
      }
      const startedAt = clock();
      try {
        return await work();
      } finally {
        spentMs += clock().since(startedAt).total("millisecond");
      }
    },
    wasCutShort: () => cutShort,
  };
}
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

// id-cursor paging like purgeHardDeleteRowsWithFiles: rows whose op fails stay in the table, so an
// unordered limit-page would fetch the same stuck rows every run. batchLimit bounds the successes.
async function purgeMatchingRows(
  db: DbRunner,
  table: SchemaTable,
  where: WhereObject,
  batchLimit: number,
  budget: TimeBudget,
  op: (id: EntityId) => Promise<{ readonly isSuccess: boolean }>,
): Promise<number> {
  let count = 0;
  let cursor: EntityId | null = null;
  while (count < batchLimit && !budget.wasCutShort()) {
    const pageWhere: WhereObject = cursor === null ? where : { ...where, id: { gt: cursor } };
    const rows = await selectMany<{ id: EntityId }>(db, table, pageWhere, {
      limit: batchLimit,
      orderBy: { col: "id" },
    });
    if (rows.length === 0) break;
    for (const row of rows) {
      cursor = row.id;
      const res = await budget.run(() => op(row.id));
      if (res?.isSuccess) count++;
      if (count >= batchLimit || budget.wasCutShort()) break;
    }
  }
  return count;
}

// --- hardDelete crypto-shredding ---
//
// recordOwned/self-pii resolution (subject-resolver.ts) only ever reads
// `row.id` for these two kinds — resolveRecordSubject uses opts.entityName +
// row.id, resolveSelfPiiSubject uses row.id alone — so a `{ id }`-shaped row
// (purgeMatchingRows's hardDelete select) is enough; the with-files path's
// full row works the same way.
//
// userOwned/tenantOwned are explicitly excluded (except a whenAbsent: "self" field
// of an ownerless row, which resolves to this row's own record key): hardDelete only destroys
// THIS row's own data, but the owning user's/tenant's key may still protect
// OTHER live rows that reference the same subject — erasing it here would
// be a silent cross-row data-loss bug, not a retention fix.
function mayResolveToOwnRecordKey(field: EntityDefinition["fields"][string]): boolean {
  if ("tenantOwned" in field && field.tenantOwned === true) return false;
  if ("userOwned" in field && field.userOwned !== undefined) return isRecordKeyedField(field);
  return ("recordOwned" in field && field.recordOwned === true) || isSelfPiiField(field);
}

function resolveOwnRecordKeySubject(
  entity: EntityDefinition,
  fieldName: string,
  entityName: string,
  tenantId: TenantId,
  row: Record<string, unknown>,
): SubjectId | null {
  const field = entity.fields[fieldName];
  if (!field || !mayResolveToOwnRecordKey(field)) return null;
  const subject = resolveSubjectForField(entity, fieldName, row, { tenantId, entityName });
  // whenAbsent: "self" resolves to the owner's key while the row has an owner — never erased here
  const isUserOwned = "userOwned" in field && field.userOwned !== undefined;
  if (isUserOwned && subject?.kind !== "record") return null;
  return subject ?? null;
}

function collectHardDeleteEraseSubjects(
  entity: EntityDefinition,
  entityName: string,
  tenantId: TenantId,
  row: Record<string, unknown>,
): readonly SubjectId[] {
  const subjectsByKey = new Map<string, SubjectId>();
  for (const fieldName of collectPiiSubjectFields(entity)) {
    const subject = resolveOwnRecordKeySubject(entity, fieldName, entityName, tenantId, row);
    if (subject) subjectsByKey.set(subjectIdToKey(subject), subject);
  }
  return Array.from(subjectsByKey.values());
}

// Erases the row's own recordOwned/self-pii subject key(s) + sweeps their
// blind indexes. Called from INSIDE the same sub-transaction as the row's forget
// (see forgetRowAndEraseKeys) — an eraseKey throw rolls the forget back too,
// same crash-safety contract as run-forget-cleanup.ts (eraseKey is
// contractually idempotent per KmsAdapter, so a retried run re-erases safely).
async function eraseHardDeletedRowKeys(args: {
  readonly kms: KmsAdapter | undefined;
  readonly tx: DbRunner;
  readonly registry: Registry;
  readonly entity: EntityDefinition;
  readonly entityName: string;
  readonly tenantId: TenantId;
  readonly row: Record<string, unknown>;
  readonly cause: RowForgetCause;
  readonly searchAdapter: SearchAdapter | undefined;
}): Promise<void> {
  // The forget already removed the projection row, so the subject purge below can no longer find
  // this row to drop its search document; it is removed by id here.
  if (args.searchAdapter) {
    await args.searchAdapter.remove(args.tenantId, args.entityName, String(args.row["id"]));
  }
  // skip: no KMS adapter, so there are no per-subject keys to erase
  if (!args.kms) return;
  const subjects = collectHardDeleteEraseSubjects(
    args.entity,
    args.entityName,
    args.tenantId,
    args.row,
  );
  for (const subject of subjects) {
    const subjectKey = subjectIdToKey(subject);
    await args.kms.eraseKey(subject, {
      requestId: `${args.cause.requestPrefix}:${args.entityName}:${String(args.row["id"])}`,
      eraseReason: args.cause.eraseReason,
    });
    await nullBlindIndexesForSubject(args.tx, args.registry.features, subjectKey);
    // Snapshots may hold decrypted state and search documents the plaintext of the erased subject.
    await deleteSnapshotsReachingSubject(args.tx, subjectKey);
    if (args.searchAdapter) {
      await purgeSearchDocumentsForSubject(
        args.tx,
        args.registry.features,
        args.searchAdapter,
        subjectKey,
        subject,
      );
    }
  }
}

export type RowForgetCause = { readonly requestPrefix: string; readonly eraseReason: string };

const RETENTION_HARD_DELETE_CAUSE: RowForgetCause = {
  requestPrefix: "data-retention:hardDelete",
  eraseReason: "data-retention:hardDelete",
};

// Shared by both hardDelete paths (purgeMatchingRows's op below and
// purgeHardDeleteRowWithFiles) so the erase-after-forget ordering can't be
// forgotten on either one. Wraps the executor's own forget() (which already
// opens its own nested savepoints) in one sub-transaction that also covers
// eraseKey + the blind-index sweep — a KMS failure rolls the whole row back,
// not just the forget. The retention job hands in a pool connection, so this
// must open a real BEGIN there; a savepoint-if-supported helper would run
// unconfined and leave the row gone with its key still live.
export async function forgetRowAndEraseKeys(args: {
  readonly db: DbRunner;
  readonly executor: ReturnType<typeof createEventStoreExecutor>;
  readonly entity: EntityDefinition;
  readonly entityName: string;
  readonly tenantId: TenantId;
  readonly systemUser: SessionUser;
  readonly rowId: EntityId;
  readonly row: Record<string, unknown>;
  readonly kms: KmsAdapter | undefined;
  readonly registry: Registry;
  readonly cause?: RowForgetCause;
  readonly searchAdapter?: SearchAdapter;
}): Promise<{ readonly isSuccess: boolean; readonly error?: { readonly message: string } }> {
  const cause = args.cause ?? RETENTION_HARD_DELETE_CAUSE;
  return runInSubTransaction(args.db, async (sp) => {
    const tdb = createTenantDb({
      db: sp,
      tenantId: args.tenantId,
      mode: "system",
      reason:
        "retention sweep or tenant destruction forgets one row as its owning tenant, outside any request scope",
    });
    const result = await args.executor.forget({ id: args.rowId }, args.systemUser, tdb);
    if (!result.isSuccess) return { isSuccess: false, error: result.error };
    await eraseHardDeletedRowKeys({
      kms: args.kms,
      tx: sp,
      registry: args.registry,
      entity: args.entity,
      entityName: args.entityName,
      tenantId: args.tenantId,
      row: args.row,
      cause,
      searchAdapter: args.searchAdapter,
    });
    await eraseNotesOfDeletedRow({
      registry: args.registry,
      tx: sp,
      entityName: args.entityName,
      rowId: String(args.rowId),
      erasedBy: args.systemUser.id,
    });
    return { isSuccess: true };
  });
}

// A failing search index or KMS rolls the row back; it stays for the next run and must not stop the rest of the tenant.
async function forgetRowFailingClosed(
  args: Parameters<typeof forgetRowAndEraseKeys>[0],
  onFailed: () => void,
): Promise<{ readonly isSuccess: boolean }> {
  try {
    const result = await forgetRowAndEraseKeys(args);
    if (!result.isSuccess) {
      log.warn(
        `hardDelete tenant=${args.tenantId} entity=${args.entityName} row=${String(args.rowId)} refused, left for the next run`,
      );
      onFailed();
    }
    return result;
  } catch (err) {
    log.warn(
      `hardDelete tenant=${args.tenantId} entity=${args.entityName} row=${String(args.rowId)} failed, left for the next run: ${errorKindOf(err)}`,
    );
    onFailed();
    return { isSuccess: false };
  }
}

// All record-keyed fields of a row share one key, so erasing it also destroys a field that has no
// anonymize function and would silently lose its content; in that case the key stays. File fields
// count too: events of the old PII backfill can still carry them encrypted, and a rebuild would
// read them as erased.
function ownKeyErasurePlan(
  entity: EntityDefinition,
  entityName: string,
  tenantId: TenantId,
  row: Record<string, unknown>,
  targets: Record<string, unknown>,
): { readonly subjects: readonly SubjectId[]; readonly hasFieldWithoutAnonymize: boolean } {
  const subjectsByKey = new Map<string, SubjectId>();
  let hasFieldWithoutAnonymize = false;
  for (const fieldName of collectPiiSubjectFields(entity)) {
    const subject = resolveOwnRecordKeySubject(entity, fieldName, entityName, tenantId, row);
    // personal: "self" resolves to the user key user:<rowId>, which also protects data outside this
    // row, so only subjects of kind "record" are ever destroyed here.
    if (subject?.kind !== "record") continue;
    subjectsByKey.set(subjectIdToKey(subject), subject);
    if (!(fieldName in targets)) hasFieldWithoutAnonymize = true;
  }
  return { subjects: Array.from(subjectsByKey.values()), hasFieldWithoutAnonymize };
}

function reportSkipOncePerEntity(
  skipped: RetentionCleanupSkip[],
  entityName: string,
  reason: RetentionCleanupSkip["reason"],
): void {
  const alreadyReported = skipped.some(
    (skip) => skip.entityName === entityName && skip.reason === reason,
  );
  if (!alreadyReported) skipped.push({ entityName, reason });
}

// eraseKey runs last: it is final the moment it returns and no rollback brings the key back, and a
// write into the field after it ends in subjectErasedConflict. A failed index or snapshot step
// therefore still leaves a live key, and the next run repeats the whole row. If only the commit
// fails, the row comes back with an erased key and the pending-changes diff leaves those fields alone.
// A row that fails is logged and left for the next run; it must not stop the rest of the tenant.
async function anonymizeRowAndEraseOwnKeys(args: {
  readonly db: DbRunner;
  readonly executor: ReturnType<typeof createEventStoreExecutor>;
  readonly entity: EntityDefinition;
  readonly entityName: string;
  readonly tenantId: TenantId;
  readonly systemUser: SessionUser;
  readonly rowId: EntityId;
  readonly row: Record<string, unknown>;
  readonly changes: Record<string, unknown>;
  readonly targets: Record<string, unknown>;
  readonly kms: KmsAdapter | undefined;
  readonly registry: Registry;
  readonly skipped: RetentionCleanupSkip[];
}): Promise<{ readonly isSuccess: boolean }> {
  const plan = ownKeyErasurePlan(
    args.entity,
    args.entityName,
    args.tenantId,
    args.row,
    args.targets,
  );
  const update = (tdb: TenantDb) =>
    args.executor.update({ id: args.rowId, changes: args.changes }, args.systemUser, tdb, {
      skipOptimisticLock: true,
      // The sweep also selects soft-deleted rows; their personal data expires like any other.
      includeDeleted: true,
      writePurpose: WritePurposes.retention,
    });
  const tenantDbOn = (runner: DbRunner) =>
    createTenantDb({
      db: runner,
      tenantId: args.tenantId,
      mode: "system",
      reason:
        "retention sweep anonymizes rows of the tenant being swept, outside any request scope",
    });
  if (plan.hasFieldWithoutAnonymize) {
    reportSkipOncePerEntity(args.skipped, args.entityName, "record_key_field_without_anonymize");
  }
  const kms = args.kms;
  try {
    // Always a sub-transaction: a swallowed SQL error must not leave an enclosing transaction aborted.
    return await runInSubTransaction(args.db, async (sp) => {
      const result = await update(tenantDbOn(sp));
      if (!result.isSuccess) {
        log.warn(
          `anonymize tenant=${args.tenantId} entity=${args.entityName} row=${String(args.rowId)} update rejected (${result.error.code}), left for the next run`,
        );
        reportSkipOncePerEntity(args.skipped, args.entityName, "anonymize_failed");
        return { isSuccess: false };
      }
      if (!kms || plan.subjects.length === 0 || plan.hasFieldWithoutAnonymize) {
        return { isSuccess: true };
      }
      for (const subject of plan.subjects) {
        await nullBlindIndexesForSubject(sp, args.registry.features, subjectIdToKey(subject));
      }
      await deleteSnapshotsOfAggregate(sp, {
        tenantId: args.tenantId,
        aggregateType: args.entityName,
        aggregateId: String(args.rowId),
      });
      for (const subject of plan.subjects) {
        await kms.eraseKey(subject, {
          requestId: `data-retention:anonymize:${args.entityName}:${String(args.rowId)}`,
          eraseReason: "data-retention:anonymize",
        });
      }
      return { isSuccess: true };
    });
  } catch (err) {
    log.warn(
      `anonymize tenant=${args.tenantId} entity=${args.entityName} row=${String(args.rowId)} failed, left for the next run: ${errorKindOf(err)}`,
    );
    reportSkipOncePerEntity(args.skipped, args.entityName, "anonymize_failed");
    return { isSuccess: false };
  }
}

// --- hardDelete + file-fields ---

// Throws (unsafe key, missing list permission) must fail this row closed,
// not abort the whole tenant run.
async function deleteFileFailingClosed(
  key: string,
  files: FileContext,
  logContext: string,
): Promise<readonly string[]> {
  try {
    return await deleteFileRefBytes(files, { storageKey: key }, "data-retention:hardDelete");
  } catch (err) {
    log.warn(`hardDelete ${logContext} storage cleanup threw: ${errorKindOf(err)}`);
    return [key];
  }
}

async function purgeHardDeleteRowWithFiles(args: {
  readonly db: DbRunner;
  readonly table: SchemaTable;
  readonly fileHolders: readonly SingleFileHolder[];
  readonly tenantId: TenantId;
  readonly entityName: string;
  readonly entity: EntityDefinition;
  readonly rowId: EntityId;
  readonly row: Record<string, unknown>;
  readonly files: FileContext | undefined;
  readonly entityExecutor: ReturnType<typeof createEventStoreExecutor>;
  readonly fileRefExecutor: ReturnType<typeof createEventStoreExecutor>;
  readonly systemUser: SessionUser;
  readonly tdb: TenantDb;
  readonly kms: KmsAdapter | undefined;
  readonly searchAdapter: SearchAdapter | undefined;
  readonly registry: Registry;
  readonly deleteWithoutFileStorage: boolean;
  readonly onSkip: (
    reason: "missing_file_storage" | "file_delete_failed" | "hard_delete_failed",
  ) => void;
}): Promise<boolean> {
  const logContext = `tenant=${args.tenantId} entity=${args.entityName} row=${String(args.rowId)}`;
  const files = args.files;
  const outcome = await purgeRowFileRefs({
    db: args.db,
    tenantId: args.tenantId,
    entityName: args.entityName,
    entity: args.entity,
    table: args.table,
    fileHolders: args.fileHolders,
    row: args.row,
    deleteBytes: files
      ? (key) => deleteFileFailingClosed(key, files, logContext)
      : args.deleteWithoutFileStorage
        ? async () => {
            log.warn(`${logContext} no file storage wired, bytes of a stored file are not deleted`);
            return [];
          }
        : undefined,
    fileRefForget: async (fileRefId) =>
      (await args.fileRefExecutor.forget({ id: fileRefId }, args.systemUser, args.tdb)).isSuccess,
    fileRefRebind: async (fileRefId, from, to) => {
      try {
        return (
          (await rebindFileRef(
            { db: args.tdb, registry: args.registry, user: args.systemUser },
            { fileRefId, from, to },
          )) === "rebound"
        );
      } catch (error) {
        log.warn(
          `${logContext} rebind of fileRef=${fileRefId} to ${to.entityType}/${to.entityId}.${to.fieldName} failed, row skipped: ${errorKindOf(error)}`,
        );
        return false;
      }
    },
    onBytesDeleteFailed: (failedKeys) => {
      log.warn(`hardDelete ${logContext} storage delete failed for ${failedKeys.length} file(s)`);
    },
  });
  if (outcome !== "purged") {
    args.onSkip(outcome);
    return false;
  }
  return (
    await forgetRowFailingClosed(
      {
        db: args.db,
        executor: args.entityExecutor,
        entity: args.entity,
        entityName: args.entityName,
        tenantId: args.tenantId,
        systemUser: args.systemUser,
        rowId: args.rowId,
        row: args.row,
        kms: args.kms,
        registry: args.registry,
        searchAdapter: args.searchAdapter,
      },
      () => args.onSkip("hard_delete_failed"),
    )
  ).isSuccess;
}

// hardDelete page for an entity WITH file/image/files/images fields — loads
// full rows (not just id) so file-field values are available, and reports
// each skip reason at most once per entity per run (repeat skips would just
// be noise; the per-row failure is already warned above).
async function purgeHardDeleteRowsWithFiles(args: {
  readonly db: DbRunner;
  readonly table: SchemaTable;
  readonly fileHolders: readonly SingleFileHolder[];
  readonly where: WhereObject;
  readonly batchLimit: number;
  readonly tenantId: TenantId;
  readonly entityName: string;
  readonly entity: EntityDefinition;
  readonly files: FileContext | undefined;
  readonly entityExecutor: ReturnType<typeof createEventStoreExecutor>;
  readonly fileRefExecutor: ReturnType<typeof createEventStoreExecutor>;
  readonly systemUser: SessionUser;
  readonly tdb: TenantDb;
  readonly kms: KmsAdapter | undefined;
  readonly searchAdapter: SearchAdapter | undefined;
  readonly registry: Registry;
  readonly deleteWithoutFileStorage: boolean;
  readonly skipped: RetentionCleanupSkip[];
  readonly budget: TimeBudget;
}): Promise<number> {
  const reasonsSeen = new Set<RetentionCleanupSkip["reason"]>();
  const onSkip = (reason: "missing_file_storage" | "file_delete_failed" | "hard_delete_failed") => {
    // skip: reason already reported for this entity in this run
    if (reasonsSeen.has(reason)) return;
    reasonsSeen.add(reason);
    args.skipped.push({ entityName: args.entityName, reason });
  };

  // id-cursor paging: rows skipped (missing storage, failed delete) stay in the
  // table, so an unordered limit-page would re-fetch the same stuck rows every
  // run and starve every row behind them. batchLimit bounds the DELETES.
  let count = 0;
  let cursor: EntityId | null = null;
  while (count < args.batchLimit && !args.budget.wasCutShort()) {
    const pageWhere: WhereObject =
      cursor === null ? args.where : { ...args.where, id: { gt: cursor } };
    const rows = await selectMany<Record<string, unknown>>(args.db, args.table, pageWhere, {
      limit: args.batchLimit,
      orderBy: { col: "id" },
    });
    if (rows.length === 0) break;
    for (const row of rows) {
      const rawId = row["id"];
      if (typeof rawId !== "string" && typeof rawId !== "number") {
        throw new InternalError({
          message: `data-retention: ${args.entityName} row has no usable id (got ${typeof rawId})`,
        });
      }
      const rowId = rawId;
      cursor = rowId;
      const ok = await args.budget.run(() =>
        purgeHardDeleteRowWithFiles({
          db: args.db,
          table: args.table,
          fileHolders: args.fileHolders,
          tenantId: args.tenantId,
          entityName: args.entityName,
          entity: args.entity,
          rowId,
          row,
          files: args.files,
          entityExecutor: args.entityExecutor,
          fileRefExecutor: args.fileRefExecutor,
          systemUser: args.systemUser,
          tdb: args.tdb,
          kms: args.kms,
          searchAdapter: args.searchAdapter,
          registry: args.registry,
          deleteWithoutFileStorage: args.deleteWithoutFileStorage,
          onSkip,
        }),
      );
      if (ok) count++;
      if (count >= args.batchLimit || args.budget.wasCutShort()) break;
    }
  }
  return count;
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
  let count = 0;
  let cursor: EntityId | null = null;
  while (count < batchLimit && !budget.wasCutShort()) {
    const pageWhere: WhereObject = cursor === null ? where : { ...where, id: { gt: cursor } };
    const rows = await selectMany<Record<string, unknown>>(db, table, pageWhere, {
      limit: batchLimit,
      orderBy: { col: "id" },
    });
    if (rows.length === 0) break;
    for (const row of rows) {
      const rowId = row["id"] as EntityId; // @cast-boundary db-row
      cursor = rowId;
      const changes = await pendingAnonymizeChanges(row, targets);
      if (Object.keys(changes).length === 0) continue;
      const res = await budget.run(() => op(rowId, changes, row));
      if (res?.isSuccess) count++;
      if (count >= batchLimit || budget.wasCutShort()) break;
    }
  }
  return count;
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

async function hardDeleteMatchingRows(args: {
  readonly db: DbRunner;
  readonly table: SchemaTable;
  readonly where: WhereObject;
  readonly batchLimit: number;
  readonly tenantId: TenantId;
  readonly entityName: string;
  readonly entity: EntityDefinition;
  readonly files: FileContext | undefined;
  readonly systemUser: SessionUser;
  readonly tdb: TenantDb;
  readonly kms: KmsAdapter | undefined;
  readonly searchAdapter: SearchAdapter | undefined;
  readonly registry: Registry;
  readonly fileHolders: readonly SingleFileHolder[];
  // A tenant being destroyed has nothing left to keep file bytes for; without storage the rows go
  // anyway, otherwise the destruction would wait forever for a provider that is not coming.
  readonly deleteWithoutFileStorage: boolean;
  readonly skipped: RetentionCleanupSkip[];
  readonly budget: TimeBudget;
}): Promise<number> {
  const executor = createEventStoreExecutor(args.table, args.entity, {
    entityName: args.entityName,
  });
  const filePlan = planFileFields(args.entity.fields);
  if (filePlan.singleFields.length === 0 && filePlan.multiFields.length === 0) {
    return await purgeMatchingRows(
      args.db,
      args.table,
      args.where,
      args.batchLimit,
      args.budget,
      (id) =>
        forgetRowFailingClosed(
          {
            db: args.db,
            executor,
            entity: args.entity,
            entityName: args.entityName,
            tenantId: args.tenantId,
            systemUser: args.systemUser,
            rowId: id,
            row: { id },
            kms: args.kms,
            registry: args.registry,
            searchAdapter: args.searchAdapter,
          },
          () => reportSkipOncePerEntity(args.skipped, args.entityName, "hard_delete_failed"),
        ),
    );
  }
  const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
    entityName: "fileRef",
  });
  return await purgeHardDeleteRowsWithFiles({
    db: args.db,
    table: args.table,
    fileHolders: args.fileHolders,
    where: args.where,
    batchLimit: args.batchLimit,
    tenantId: args.tenantId,
    entityName: args.entityName,
    entity: args.entity,
    files: args.files,
    entityExecutor: executor,
    fileRefExecutor,
    systemUser: args.systemUser,
    tdb: args.tdb,
    kms: args.kms,
    searchAdapter: args.searchAdapter,
    registry: args.registry,
    deleteWithoutFileStorage: args.deleteWithoutFileStorage,
    skipped: args.skipped,
    budget: args.budget,
  });
}

export async function runRetentionCleanup(
  args: RunRetentionCleanupArgs,
): Promise<RunRetentionCleanupResult> {
  const { db, registry, tenantId, preloadedTenantPreset, now } = args;
  const batchLimit = args.batchLimit ?? DEFAULT_BATCH_LIMIT;
  const clock = args.clock ?? (() => getTemporal().Now.instant());
  const kms = args.kms ?? configuredPiiSubjectKms();

  let hardDeleted = 0;
  let softDeleted = 0;
  let anonymized = 0;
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

  for (const proj of registry.getAllProjections().values()) {
    // Only implicit entity projections with a table; custom projections and unmanaged tables (sessions) are excluded.
    if (proj.isImplicit !== true || typeof proj.source !== "string" || !proj.table) continue;
    const entityName = proj.source;

    const resolved = await resolveRetentionPolicyForTenant({
      db,
      registry,
      tenantId,
      entityName,
      preloadedTenantPreset,
      preloadedOverride: overrideByEntity.get(entityName) ?? null,
    });
    const policy = resolved.policy;
    if (!policy) continue;
    const entity = registry.getEntity(entityName);
    if (!entity) continue;

    const declaredReference = policy.reference ?? DEFAULT_REFERENCE_FIELD;
    const referenceField = FRAMEWORK_REFERENCE_ALIAS[declaredReference] ?? declaredReference;

    if (propertyOf(proj.table, referenceField) === undefined) {
      skipped.push({ entityName, reason: "missing_reference_column" });
      continue;
    }

    const cutoff = computeCutoff(policy.keepFor, now);
    const where: WhereObject = { [referenceField]: { lt: cutoff } };
    // Apply tenant scoping only when the table has a tenantId column, as in
    // soft-delete-cleanup. Without this filter, one tenant could affect another
    // tenant's rows.
    if (propertyOf(proj.table, "tenantId") !== undefined) {
      where["tenantId"] = tenantId;
    }

    const budget = createTimeBudget(clock);

    switch (policy.strategy) {
      case "hardDelete": {
        hardDeleted += await hardDeleteMatchingRows({
          db,
          table: proj.table,
          where,
          batchLimit,
          tenantId,
          entityName,
          entity,
          files: args.files,
          systemUser,
          tdb,
          kms,
          searchAdapter: args.searchAdapter,
          registry,
          fileHolders,
          deleteWithoutFileStorage: false,
          skipped,
          budget,
        });
        break;
      }
      case "softDelete": {
        if (
          propertyOf(proj.table, "isDeleted") === undefined ||
          propertyOf(proj.table, "deletedAt") === undefined
        ) {
          skipped.push({ entityName, reason: "missing_softdelete_columns" });
          break;
        }
        const executor = createEventStoreExecutor(proj.table, entity, { entityName });
        softDeleted += await purgeMatchingRows(
          db,
          proj.table,
          { ...where, isDeleted: false },
          batchLimit,
          budget,
          (id) =>
            executor.delete({ id }, systemUser, tdb, { writePurpose: WritePurposes.retention }),
        );
        break;
      }
      // blockDelete = Legal-Hold: rows stay untouched during keepFor (the
      // cutoff-WHERE guarantees that), user-forget anonymizes instead of
      // deleting (run-forget-cleanup maps blockDelete → anonymize). AFTER the
      // hold expires the anonymize-field functions run — business data stays,
      // the person link goes (fields.ts contract). Same executor path as the
      // anonymize strategy, so both cases share it.
      case "anonymize":
      case "blockDelete": {
        // A tenant held in destroyHeld has its expired blockDelete rows removed for good;
        // anonymizing them would keep the account's data stored for nothing.
        if (policy.strategy === "blockDelete" && args.purgeExpiredBlockDelete === true) {
          // A row whose reference was never set has no running keepFor, so it would block the release forever.
          for (const expired of [where, { ...where, [referenceField]: null }]) {
            hardDeleted += await hardDeleteMatchingRows({
              db,
              table: proj.table,
              where: expired,
              batchLimit,
              tenantId,
              entityName,
              entity,
              files: args.files,
              systemUser,
              tdb,
              kms,
              searchAdapter: args.searchAdapter,
              registry,
              fileHolders,
              deleteWithoutFileStorage: true,
              skipped,
              budget,
            });
          }
          break;
        }
        const targets = await resolveAnonymizeTargets(entity.fields);
        if (!targets) {
          // blockDelete without anonymize fields is a pure hold only while the
          // entity has no field that CAN carry anonymize: a subjectRef-only
          // person link outlives the hold and is cut by the user-data forget
          // hook. A personal field lacking its anonymize function would stay
          // stored past the hold, so that case is still reported.
          if (policy.strategy === "anonymize" || entityHasAnonymizableSubjectField(entity.fields)) {
            skipped.push({ entityName, reason: "missing_anonymize_fields" });
          }
          break;
        }
        const executor = createEventStoreExecutor(proj.table, entity, { entityName });
        anonymized += await anonymizeMatchingRows(
          db,
          proj.table,
          where,
          batchLimit,
          targets,
          (id, changes, row) =>
            anonymizeRowAndEraseOwnKeys({
              db,
              executor,
              entity,
              entityName,
              tenantId,
              systemUser,
              rowId: id,
              row,
              changes,
              targets,
              kms,
              registry,
              skipped,
            }),
          budget,
        );
        break;
      }
    }

    if (budget.wasCutShort()) skipped.push({ entityName, reason: "time_budget_exhausted" });
  }

  return { hardDeleted, softDeleted, anonymized, skipped };
}
