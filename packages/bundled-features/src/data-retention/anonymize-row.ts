import { subjectIdToKey } from "@cosmicdrift/kumiko-framework/crypto";
import {
  type createEventStoreExecutor,
  nullBlindIndexesForSubject,
  WritePurposes,
} from "@cosmicdrift/kumiko-framework/db";
import type { EntityId } from "@cosmicdrift/kumiko-framework/engine";
import { deleteSnapshotsOfAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { errorKindOf, runInSubTransaction } from "../shared/index.ts";
import { type EntitySweep, reportSkipOncePerEntity } from "./entity-sweep.ts";
import { distinctSubjects, ownKeyFields } from "./forget-row.ts";

const log = createFallbackLogger("data-retention");

// eraseKey runs last: it is final the moment it returns and no rollback brings the key back, and a
// write into the field after it ends in subjectErasedConflict. A failed index or snapshot step
// therefore still leaves a live key, and the next run repeats the whole row. If only the commit
// fails, the row comes back with an erased key and the pending-changes diff leaves those fields alone.
// A row that fails is logged and left for the next run; it must not stop the rest of the tenant.
export async function anonymizeRowAndEraseOwnKeys(
  sweep: EntitySweep,
  executor: ReturnType<typeof createEventStoreExecutor>,
  targets: Record<string, unknown>,
  rowId: EntityId,
  changes: Record<string, unknown>,
  row: Record<string, unknown>,
): Promise<{ readonly isSuccess: boolean }> {
  const { entity, entityName, tenantId, kms, registry, skipped } = sweep;
  // personal: "self" resolves to the user key user:<rowId>, which also protects data outside this
  // row, so only subjects of kind "record" are ever destroyed here.
  const recordFields = ownKeyFields(entity, entityName, tenantId, row).filter(
    (f) => f.subject.kind === "record",
  );
  const subjects = distinctSubjects(recordFields.map((f) => f.subject));
  // All record-keyed fields of a row share one key, so erasing it also destroys a field that has no
  // anonymize function and would silently lose its content; in that case the key stays. File fields
  // count too: events of the old PII backfill can still carry them encrypted, and a rebuild would
  // read them as erased.
  const hasFieldWithoutAnonymize = recordFields.some((f) => !(f.fieldName in targets));
  if (hasFieldWithoutAnonymize) {
    reportSkipOncePerEntity(skipped, entityName, "record_key_field_without_anonymize");
  }
  try {
    // Always a sub-transaction: a swallowed SQL error must not leave an enclosing transaction aborted.
    return await runInSubTransaction(sweep.db, async (sp) => {
      const tdb = createTenantDb({
        db: sp,
        tenantId,
        mode: "system",
        reason:
          "retention sweep anonymizes rows of the tenant being swept, outside any request scope",
      });
      const result = await executor.update({ id: rowId, changes }, sweep.systemUser, tdb, {
        skipOptimisticLock: true,
        // The sweep also selects soft-deleted rows; their personal data expires like any other.
        includeDeleted: true,
        writePurpose: WritePurposes.retention,
      });
      if (!result.isSuccess) {
        log.warn(
          `anonymize tenant=${tenantId} entity=${entityName} row=${String(rowId)} update rejected (${result.error.code}), left for the next run`,
        );
        reportSkipOncePerEntity(skipped, entityName, "anonymize_failed");
        return { isSuccess: false };
      }
      const keepsKey = subjects.length === 0 || hasFieldWithoutAnonymize;
      if (!kms || keepsKey) return { isSuccess: true };
      for (const subject of subjects) {
        await nullBlindIndexesForSubject(sp, registry.features, subjectIdToKey(subject));
      }
      await deleteSnapshotsOfAggregate(sp, {
        tenantId,
        aggregateType: entityName,
        aggregateId: String(rowId),
      });
      for (const subject of subjects) {
        await kms.eraseKey(subject, {
          requestId: `data-retention:anonymize:${entityName}:${String(rowId)}`,
          eraseReason: "data-retention:anonymize",
        });
      }
      return { isSuccess: true };
    });
  } catch (err) {
    log.warn(
      `anonymize tenant=${tenantId} entity=${entityName} row=${String(rowId)} failed, left for the next run: ${errorKindOf(err)}`,
    );
    reportSkipOncePerEntity(skipped, entityName, "anonymize_failed");
    return { isSuccess: false };
  }
}
