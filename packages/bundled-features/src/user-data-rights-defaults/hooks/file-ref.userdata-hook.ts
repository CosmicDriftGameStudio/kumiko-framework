import {
  createEventStoreExecutor,
  type TenantDb,
  WritePurposes,
} from "@cosmicdrift/kumiko-framework/db";
import { deleteStoredFileAndDerivatives } from "@cosmicdrift/kumiko-framework/derivatives";
import {
  createSystemUser,
  type FieldDefinition,
  type Registry,
  type SessionUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
  type UserDataHookCtx,
  type UserDataStorageProvider,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import {
  fileRefEntity,
  fileRefsTable,
  resolveActionFormFileField,
} from "@cosmicdrift/kumiko-framework/files";
import { collectErasureFailure, throwIfErasureFailed } from "../../shared/index.ts";

const ERROR_CONTEXT = "user-data-rights-defaults:fileRef";

// Forget writes go through the executor (events), not deleteMany/updateMany:
// a projection rebuild replays the events, so the erasure survives. Eventless
// writes are wiped/resurrected on rebuild — the Art.17 hole this fixes. Bounded:
// per-user forget flows are rare, so per-row events are acceptable.
const crud = createEventStoreExecutor(fileRefsTable, fileRefEntity, { entityName: "fileRef" });

// User-data hook for the fileRef entity.
//
// The export hook returns metadata for all of the user's FileRefs, with the
// subject resolved through insertedById. Storage-provider binary streams are
// not included directly; signed download URLs package them into the ZIP
// separately.
//
// The delete hook removes the fileRef row and binary:
//   "delete":    storageProvider.delete() per file + row hard-delete — but
//                ONLY for rows whose field is marked as PII of the person
//                (isPersonalFileRow). All other rows (business/tenant data,
//                no resolvable field, no annotation) go through
//                severPersonLink instead, even when the entity strategy is
//                "delete" — the uploader axis (insertedById) is not the
//                subject axis.
//   "anonymize": insertedById=null; row and binary survive (FK refs can still
//                point at it; person-link removed). This applies to ALL rows
//                when a retention override on fileRef (anonymize or
//                blockDelete, e.g. a statutory retention duty) sets the
//                strategy, regardless of the field.
//
// **Provider resolution:** the provider is obtained at runtime from
// `ctx.buildStorageProvider(ctx.tenantId)`. The forget orchestrator builds it
// from the mounted file-foundation, using the SAME store as upload and export
// (delete-target == upload-target by construction). No provider is captured at
// mount time.
//
// **Two error classes are handled differently:**
//   1. Resolution fails (no provider configured / configResolver missing) →
//      NOT fail-closed: warn per invocation and perform a row-only delete. A
//      misconfigured store must not permanently block the Art. 17 deletion;
//      the boot guard exposes the misconfiguration, and binaries are removed
//      once a provider exists.
//   2. Binary DELETE fails even though a provider exists → FAIL-CLOSED: the
//      hook throws after the loop, the per-user sub-transaction rolls back,
//      the user remains DeletionRequested, and the next run retries (delete is
//      idempotent → converges). Swallowing the error and deleting the row would
//      mark erasure as "done" while leaving the bytes behind. Only this
//      sub-transaction rolls back; there is no global rollback. The anonymize
//      path retains the row and binary, so it has no error to swallow.
//
// Caveat: hard-delete via deleteMany emits no fileRef.deleted event, so
// storage-tracking does not decrement. If the files being deleted were not
// soft-deleted first, `tenant_storage_usage` remains inflated. Forget flows are
// rare and bounded; an executor.purge API will follow with trashed-files GC.

export const fileRefExportHook: UserDataExportHook = async (ctx) => {
  // isDeleted:false — soft-deleted (trashed) files are excluded from the
  // export bundle. The forget hook below still processes them.
  const rawRows = await ctx.db.selectMany(fileRefsTable, {
    tenantId: ctx.tenantId,
    insertedById: ctx.userId,
    isDeleted: false,
  });

  // @cast-boundary db-row: drizzle returns insertedAt as an Instant
  // (framework-customType). JSON export requires a string —
  // .toString() works for both Temporal.Instant and Date.
  const rows = rawRows.map((r) => {
    const row = r as Record<string, unknown>; // @cast-boundary recursive-walk
    return {
      id: String(row["id"]),
      storageKey: String(row["storageKey"]),
      fileName: String(row["fileName"]),
      mimeType: String(row["mimeType"]),
      size: typeof row["size"] === "number" ? row["size"] : 0,
      insertedAt: String(row["insertedAt"] ?? ""),
    };
  });

  if (rows.length === 0) return null;

  return {
    entity: "fileRef",
    rows: rows.map((r) => ({
      id: r.id,
      fileName: r.fileName,
      mimeType: r.mimeType,
      size: r.size,
      insertedAt: r.insertedAt,
    })),
    // The fileRefs list is passed to the storage provider, which generates
    // signed URLs and adds the files to the ZIP.
    fileRefs: rows.map((r) => ({
      fileRefId: r.id,
      storageKey: r.storageKey,
      fileName: r.fileName,
    })),
  };
};

// Resolve the per-tenant provider the forget orchestrator injected. A
// resolution failure (no provider configured / configResolver absent) collapses
// to `undefined` so the hook degrades to a row-only delete instead of throwing —
// see error-class 1 in the header. A working-provider binary-delete failure is
// handled separately (fail-closed) below.
async function resolveProvider(ctx: UserDataHookCtx): Promise<UserDataStorageProvider | undefined> {
  if (!ctx.buildStorageProvider) return undefined;
  try {
    return await ctx.buildStorageProvider(ctx.tenantId);
  } catch {
    // skip: provider unresolvable (not configured) → fall through to row-only
    // delete; the warn below gives operator visibility, boot guard catches it.
    return undefined;
  }
}

// Per-row Art.17 decision: whether THIS file's field
// carries personal data of the forgotten person, or is business/tenant data
// that merely loses its uploader-attribution. insertedById names who
// UPLOADED the file, not whose data it is — a dealer's vehicle photo
// uploaded by an employee is the dealer's business data, not the employee's
// PII. The field's own personal-annotation decides:
//   - pii / userOwned / recordOwned → the field's content IS personal data
//     of a person (self, owner-referenced, or the record's own subject) →
//     hard-delete path.
//   - anything else (explicit `personal: false`, `tenantOwned`,
//     `subjectRef`, or no annotation at all) → not personal-to-a-person
//     content → sever the uploader link only, keep row + binary.
function isPersonalPiiField(field: FieldDefinition | undefined): boolean {
  if (!field) return false;
  return (
    ("pii" in field && field.pii === true) ||
    ("userOwned" in field && field.userOwned !== undefined) ||
    ("recordOwned" in field && field.recordOwned === true)
  );
}

// Three cases the field-lookup itself can't resolve:
//   1. Unattached upload (entityType/fieldName both null) → hard-delete: a
//      file with no entity binding belongs to nobody but its uploader.
//   2. Field exists but carries no PII annotation → anonymize (the
//      conservative path); the boot-validator warns on a PII-typical field
//      name so this stays visible and quiet-fixable via `personal`.
//   2b. Pending upload of an actionForm files field (entityType = screen QN, entityId null):
//      nothing owns it yet, so it is personal to its uploader and hard-deleted like case 1.
//   3. Entity or field not resolvable (upload hardening in file-routes.ts
//      should prevent this from ever being written; theoretical remainder
//      only) → anonymize, never a silent hard-delete.
function isPersonalFileRow(registry: Registry, row: Record<string, unknown>): boolean {
  const entityType = row["entityType"]; // @cast-boundary db-row
  const fieldName = row["fieldName"]; // @cast-boundary db-row
  if (entityType === null && fieldName === null) return true;
  if (typeof entityType !== "string" || typeof fieldName !== "string") return false;
  if (row["entityId"] === null && resolveActionFormFileField(registry, entityType, fieldName)) {
    return true;
  }
  const entity = registry.getEntity(entityType) ?? registry.getReadModelEntity(entityType);
  const fieldDef = entity?.fields[fieldName];
  return isPersonalPiiField(fieldDef);
}

// Delete every row's binary (original + any derivatives) via the provider.
// Returns the keys whose delete threw — the caller fails closed on a
// non-empty list so the sub-tx rolls back and the next forget run retries
// (delete is idempotent → converges). Derivative-listing + per-key delete
// lives in the shared derivatives helper (also used by data-retention's
// hardDelete cleanup) so this hook no longer carries its own copy.
async function deleteBinaries(
  rows: readonly Record<string, unknown>[],
  provider: UserDataStorageProvider,
): Promise<readonly string[]> {
  const failedKeys: string[] = [];
  for (const row of rows) {
    const key = row["storageKey"]; // @cast-boundary db-row
    if (typeof key !== "string" || key.length === 0) continue;
    failedKeys.push(...(await deleteStoredFileAndDerivatives(key, provider, ERROR_CONTEXT)));
  }
  return failedKeys;
}

// Null the person-link on every row via the executor (event → rebuild-safe).
// tdb: the executor needs a TenantDb (loadById → db.fetchOne), not the raw
// ctx.db runner.
async function severPersonLink(
  tdb: TenantDb,
  systemUser: SessionUser,
  rows: readonly Record<string, unknown>[],
): Promise<void> {
  const failures: string[] = [];
  for (const row of rows) {
    const id = row["id"]; // @cast-boundary db-row
    if (typeof id !== "string") continue;
    // includeDeleted: the forget query also returns trashed files.
    const severed = await crud.update({ id, changes: { insertedById: null } }, systemUser, tdb, {
      skipOptimisticLock: true,
      includeDeleted: true,
      writePurpose: WritePurposes.erasure,
    });
    collectErasureFailure(severed, "fileRef", id, failures);
  }
  throwIfErasureFailed(failures);
}

export const fileRefDeleteHook: UserDataDeleteHook = async (ctx, strategy) => {
  const systemUser = createSystemUser(ctx.tenantId);
  const rows = await ctx.db.selectMany<Record<string, unknown>>(fileRefsTable, {
    tenantId: ctx.tenantId,
    insertedById: ctx.userId,
  });

  if (strategy !== "delete") {
    // Only reachable via an explicit retention override on fileRef:
    // policyToStrategy maps anonymize and blockDelete to "anonymize", typically
    // for a statutory retention duty (Art. 17(3)(b) GDPR, HGB/AO). Row and
    // binary must survive, so only the uploader link is severed. Applies to
    // ALL rows because the override replaces the per-field decision below,
    // which only runs for strategy="delete".
    await severPersonLink(ctx.db, systemUser, rows);
    // skip: anonymize is complete — the hard-delete path below runs only for strategy "delete".
    return;
  }

  // strategy="delete" decides PER ROW based on the field, not uniformly
  // only rows whose field is marked as PII of the person (or
  // unattached, see isPersonalFileRow) take the hard path. Everything else
  // only loses the uploader link.
  const personalRows: Record<string, unknown>[] = [];
  const businessRows: Record<string, unknown>[] = [];
  for (const row of rows) {
    (isPersonalFileRow(ctx.registry, row) ? personalRows : businessRows).push(row);
  }

  if (businessRows.length > 0) {
    await severPersonLink(ctx.db, systemUser, businessRows);
  }

  // skip: nothing left to hard-delete — businessRows above already had their person link severed via severPersonLink.
  if (personalRows.length === 0) return;

  const storageProvider = await resolveProvider(ctx);
  if (storageProvider) {
    const failedKeys = await deleteBinaries(personalRows, storageProvider);
    if (failedKeys.length > 0) {
      throw new InternalError({
        message: `[user-data-rights-defaults:fileRef] ${failedKeys.length} binary delete(s) failed — aborting forget so the rows are retried next run (keys: ${failedKeys.join(", ")})`,
      });
    }
  } else {
    // No warn-once guard: a forget-cleanup cron runs rarely enough (not a hot
    // path) that logging every occurrence is fine, and an operator who fixes the
    // provider config mid-process sees the warning stop on the very next run —
    // a module-level "warned once" flag would silence it for the rest of the
    // process even after the misconfiguration is corrected.
    // biome-ignore lint/suspicious/noConsole: misconfiguration visibility — disk-leak in forget-flow
    console.warn(
      "[user-data-rights-defaults:fileRef] no file provider resolvable from ctx.buildStorageProvider — file binaries are NOT deleted on forget (row-only delete). Mount file-foundation + a file-provider-* feature and set the provider config so erasure can reach the binaries.",
    );
  }
  // Hard-purge each row via the executor forget-verb: emits fileRef.forgotten,
  // which hard-deletes the row even though fileRef is softDelete — and, being an
  // auto-verb, the erasure replays on rebuild (created → forgotten → row gone).
  // The old hard deleteMany was resurrected on rebuild; this closes that Art.17
  // hole without a direct write.
  const failures: string[] = [];
  for (const row of personalRows) {
    const id = row["id"]; // @cast-boundary db-row
    if (typeof id !== "string") continue;
    collectErasureFailure(await crud.forget({ id }, systemUser, ctx.db), "fileRef", id, failures);
  }
  throwIfErasureFailed(failures);
};
