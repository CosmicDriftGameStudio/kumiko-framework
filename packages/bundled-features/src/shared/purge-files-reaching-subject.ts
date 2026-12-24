import {
  resolveSubjectForField,
  type SubjectId,
  SubjectResolutionError,
  subjectIdToKey,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  type DbRunner,
  selectMany,
  type WhereObject,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type EntityDefinition,
  parseTenantId,
  type Registry,
  SYSTEM_USER_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  collectSingleFileHolders,
  FILE_REF_ENTITY_NAME,
  type FileRefOwner,
  type FileRefPurgeOutcome,
  fileRefEntity,
  fileRefsTable,
  listActionFormFileFields,
  planFileFields,
  purgeRowFileRefs,
  rebindFileRef,
  type SingleFileHolder,
} from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";

// Callers' error labels read err.code, so audit events name the failure class.
export class FileSweepError extends Error {
  constructor(
    readonly code: Exclude<FileRefPurgeOutcome, "purged">,
    readonly entityName: string,
    readonly tenantId: TenantId,
  ) {
    super(`[files-purge] ${code} while purging files of entity ${entityName}`);
    this.name = "FileSweepError";
  }
}

type FileEntity = {
  readonly entityName: string;
  readonly entity: EntityDefinition;
  readonly table: Parameters<typeof selectMany>[1];
  readonly fileFields: readonly string[];
};

function collectFileEntities(registry: Registry): readonly FileEntity[] {
  const found: FileEntity[] = [];
  for (const proj of registry.getAllProjections().values()) {
    if (proj.isImplicit !== true || typeof proj.source !== "string" || !proj.table) continue;
    const entity = registry.getEntity(proj.source);
    if (!entity) continue;
    const { singleFields, multiFields } = planFileFields(entity.fields);
    const fileFields = [...singleFields, ...multiFields];
    if (fileFields.length === 0) continue;
    found.push({ entityName: proj.source, entity, table: proj.table, fileFields });
  }
  return found;
}

export type DeleteFileBytes = (storageKey: string) => Promise<readonly string[]>;

// What to do when a tenant has files to delete but no storage: fail closed (the files would
// leak while the erasure reads as done) or skip with a warning, for callers whose erasure must
// not be blocked forever by a misconfigured store.
export type MissingStoragePolicy =
  | { readonly mode: "fail" }
  | { readonly mode: "skip"; readonly warn: (tenantId: TenantId) => void };

type PurgeFilesArgs = {
  readonly registry: Registry;
  readonly db: DbRunner;
  readonly subject: SubjectId;
  readonly subjectKey: string;
  // Tenant owning the row of a record subject; a record subject without it purges nothing.
  readonly recordTenantId?: TenantId;
  readonly resolveDeleteBytes: (tenantId: TenantId) => Promise<DeleteFileBytes | undefined>;
  readonly missingStorage: MissingStoragePolicy;
};

// One erasure run; resolveDeleteBytes is asked at most once per tenant here.
type Sweep = PurgeFilesArgs & {
  readonly fileEntities: readonly FileEntity[];
  readonly fileHolders: readonly SingleFileHolder[];
};

// Candidate rows only; the exact per-field subject is verified with resolveSubjectForField,
// the same resolver that encrypted the field.
function candidateWheres(
  { subject, recordTenantId }: Sweep,
  { entityName, entity, fileFields }: FileEntity,
): readonly WhereObject[] {
  if (subject.kind === "record") {
    // Without the owning tenant the record cannot be told apart from a same-id row elsewhere.
    return entityName === subject.entity && recordTenantId !== undefined
      ? [{ id: subject.id, tenantId: recordTenantId }]
      : [];
  }
  if (subject.kind !== "user") return [];
  const wheres: WhereObject[] = [];
  for (const fieldName of fileFields) {
    const field = entity.fields[fieldName];
    if (field && "userOwned" in field && field.userOwned !== undefined) {
      wheres.push({ [field.userOwned.ownerField]: subject.userId });
    } else if (field && "pii" in field && field.pii === true && entity.idType !== "serial") {
      wheres.push({ id: subject.userId });
    }
  }
  return wheres;
}

// Only the equality shapes candidateWheres produces; values compare as strings (id types differ).
function rowMatchesCandidateWhere(
  row: Record<string, unknown>,
  wheres: readonly WhereObject[],
): boolean {
  return wheres.some((where) =>
    Object.entries(where).every(([column, value]) => String(row[column]) === String(value)),
  );
}

function fieldsResolvingToSubject(
  fileEntity: FileEntity,
  row: Record<string, unknown>,
  rowTenantId: TenantId,
  subjectKey: string,
): readonly string[] {
  return fileEntity.fileFields.filter((fieldName) => {
    try {
      const resolved = resolveSubjectForField(fileEntity.entity, fieldName, row, {
        tenantId: rowTenantId,
        entityName: fileEntity.entityName,
      });
      return resolved !== null && subjectIdToKey(resolved) === subjectKey;
    } catch (err) {
      // skip: a field whose owner cannot be resolved on this row never encrypted under this subject
      if (err instanceof SubjectResolutionError) return false;
      throw err;
    }
  });
}

// A user owning many records must not load them all at once; the id cursor keeps each page
// bounded while rows purged in place stay out of the way.
export const PURGE_CANDIDATE_PAGE_SIZE = 200;

const log = createFallbackLogger("forget-subject");

async function* candidateRowsPaged(
  db: DbRunner,
  table: FileEntity["table"],
  where: WhereObject,
): AsyncGenerator<Record<string, unknown>> {
  let cursor: unknown;
  for (;;) {
    const pageWhere: WhereObject = cursor === undefined ? where : { ...where, id: { gt: cursor } };
    const page = await selectMany<Record<string, unknown>>(db, table, pageWhere, {
      orderBy: { col: "id", direction: "asc" },
      limit: PURGE_CANDIDATE_PAGE_SIZE,
    });
    yield* page;
    // skip: a short page is the last one
    if (page.length < PURGE_CANDIDATE_PAGE_SIZE) return;
    cursor = page[page.length - 1]?.["id"];
  }
}

const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});

async function deleteBytesFailingClosed(
  deleteBytes: DeleteFileBytes,
  storageKey: string,
): Promise<readonly string[]> {
  try {
    return await deleteBytes(storageKey);
  } catch {
    // skip: an unsafe key or missing list permission fails this file closed, not the whole sweep
    return [storageKey];
  }
}

// The writes of one owning tenant: fileRefs are forgotten through the executor, as the system.
function systemWriterFor(db: DbRunner, tenantId: TenantId) {
  const user = createSystemUser(tenantId);
  const tdb = createTenantDb({
    db,
    tenantId,
    mode: "system",
    reason: "subject erasure purges file refs in every tenant that holds them",
  });
  const forgetFileRef = async (fileRefId: string): Promise<boolean> =>
    (await fileRefExecutor.forget({ id: fileRefId }, user, tdb)).isSuccess;
  return { user, tdb, forgetFileRef };
}

// Returns the failure a purge outcome stands for; a tolerated missing storage only warns.
function sweepFailureOf(
  { missingStorage }: Sweep,
  tenantId: TenantId,
  outcome: FileRefPurgeOutcome,
  entityName: string,
): FileSweepError | undefined {
  if (outcome === "purged") return undefined;
  if (outcome === "missing_file_storage" && missingStorage.mode === "skip") {
    missingStorage.warn(tenantId);
    return undefined;
  }
  return new FileSweepError(outcome, entityName, tenantId);
}

// Rows of the same subject are all erased, so they must not keep the file alive for each
// other; only rows the sweep reaches (candidate wheres) are actually erased.
function erasedBySameSweep(sweep: Sweep, tenantId: TenantId) {
  return (holder: FileRefOwner, holderRow: Record<string, unknown>): boolean => {
    const holderEntity = sweep.fileEntities.findLast((fe) => fe.entityName === holder.entityType);
    return (
      holderEntity !== undefined &&
      rowMatchesCandidateWhere(holderRow, candidateWheres(sweep, holderEntity)) &&
      fieldsResolvingToSubject(holderEntity, holderRow, tenantId, sweep.subjectKey).includes(
        holder.fieldName,
      )
    );
  };
}

async function purgeSubjectRow(
  sweep: Sweep,
  fileEntity: FileEntity,
  tenantId: TenantId,
  row: Record<string, unknown>,
  fieldNames: readonly string[],
): Promise<FileRefPurgeOutcome> {
  const { db, registry } = sweep;
  const deleteBytes = await sweep.resolveDeleteBytes(tenantId);
  const { user, tdb, forgetFileRef } = systemWriterFor(db, tenantId);
  return purgeRowFileRefs({
    db,
    tenantId,
    entityName: fileEntity.entityName,
    entity: fileEntity.entity,
    table: fileEntity.table,
    fileHolders: sweep.fileHolders,
    row,
    fieldNames,
    isHolderPurgedAlongside: erasedBySameSweep(sweep, tenantId),
    deleteBytes: deleteBytes ? (key) => deleteBytesFailingClosed(deleteBytes, key) : undefined,
    fileRefForget: forgetFileRef,
    fileRefRebind: async (fileRefId, from, to) => {
      try {
        const rebound = await rebindFileRef({ db: tdb, registry, user }, { fileRefId, from, to });
        return rebound === "rebound";
      } catch (error) {
        log.warn(
          `tenant=${tenantId} rebind of fileRef=${fileRefId} to ${to.entityType}/${to.entityId}.${to.fieldName} failed, row skipped: ${String(error)}`,
        );
        return false;
      }
    },
  });
}

// Every record row holding a file of the subject. A failed row does not stop the others; the
// first failure is returned.
async function purgeRecordFilesOfSubject(sweep: Sweep): Promise<FileSweepError | undefined> {
  let firstFailure: FileSweepError | undefined;
  for (const fileEntity of sweep.fileEntities) {
    const seenRowIds = new Set<string>();
    for (const where of candidateWheres(sweep, fileEntity)) {
      for await (const row of candidateRowsPaged(sweep.db, fileEntity.table, where)) {
        const rowId = String(row["id"]);
        const tenantId = parseTenantId(row["tenantId"]);
        // skip: a row without a tenant cannot own tenant-scoped file refs
        if (seenRowIds.has(rowId) || tenantId === null) continue;
        seenRowIds.add(rowId);

        const fieldNames = fieldsResolvingToSubject(fileEntity, row, tenantId, sweep.subjectKey);
        // skip: none of the row's file fields belongs to this subject
        if (fieldNames.length === 0) continue;

        const outcome = await purgeSubjectRow(sweep, fileEntity, tenantId, row, fieldNames);
        // Not inline after ??=, which would skip the missing-storage warning once a row failed.
        const failure = sweepFailureOf(sweep, tenantId, outcome, fileEntity.entityName);
        firstFailure ??= failure;
      }
    }
  }
  return firstFailure;
}

// Forgetting a subject erases keys; the files behind a personal file field are not ciphertext,
// so they need their own purge (bytes, derivatives, fileRef rows). The entity row stays:
// forgetting is crypto-shredding, not deletion. Tenant subjects are covered by
// files-tenant-data on tenant destroy. The storage is resolved per owning tenant because a
// subject's rows can live in any tenant.
export async function purgeFilesReachingSubject(args: PurgeFilesArgs): Promise<void> {
  // skip: tenant subjects are covered by files-tenant-data on tenant destroy
  if (args.subject.kind === "tenant") return;

  const storageByTenant = new Map<TenantId, Promise<DeleteFileBytes | undefined>>();
  const sweep: Sweep = {
    ...args,
    fileHolders: collectSingleFileHolders(args.registry),
    fileEntities: collectFileEntities(args.registry),
    resolveDeleteBytes: (tenantId) =>
      storageByTenant.getOrInsertComputed(tenantId, () => args.resolveDeleteBytes(tenantId)),
  };

  const recordFailure = await purgeRecordFilesOfSubject(sweep);
  // Runs even after an entity-sweep failure: one failed row must not leave the pending uploads.
  const pendingFailure = await purgePendingUploadsOfUser(sweep);
  const failure = recordFailure ?? pendingFailure;
  if (failure) throw failure;
}

const pendingFieldKey = (entityType: unknown, fieldName: unknown) =>
  `${entityType}\u0000${fieldName}`;

// A pending upload of an actionForm files field is keyed by the screen QN, like an entity's by its name.
function pendingFieldKeys({ fileEntities, registry }: Sweep): ReadonlySet<string> {
  return new Set([
    ...listActionFormFileFields(registry).map(({ screenQn, fieldName }) =>
      pendingFieldKey(screenQn, fieldName),
    ),
    ...fileEntities.flatMap(({ entityName, fileFields }) =>
      fileFields.map((fieldName) => pendingFieldKey(entityName, fieldName)),
    ),
  ]);
}

async function isFileRefHeldByRecord(
  db: DbRunner,
  holders: readonly SingleFileHolder[],
  tenantId: TenantId,
  fileRefId: string,
): Promise<boolean> {
  for (const holder of holders) {
    for (const field of holder.singleFields) {
      const where: WhereObject = { [field]: fileRefId };
      if (holder.tableHasTenantId) where["tenantId"] = tenantId;
      if ((await selectMany(db, holder.table, where, { limit: 1 })).length > 0) return true;
    }
  }
  return false;
}

// An upload the user made but never bound to a record has no entity row to find it through, so
// the uploader id is the only link. Only refs that originate from a registered entity file
// field count as pending uploads: config saves (a tenant logo) and server-made files never
// bind and must outlive the uploader. A legacy unbound ref a record's single file column still
// names is not pending but in use and stays with that record.
async function purgePendingUploadsOfUser(sweep: Sweep): Promise<FileSweepError | undefined> {
  const { db, registry, subject } = sweep;
  // skip: only a user uploads files without binding them to a record
  if (subject.kind !== "user") return undefined;
  // skip: the system user is not a person; its server-made files are not pending uploads
  if (subject.userId === SYSTEM_USER_ID) return undefined;
  // skip: without the files feature there is no file_refs table to sweep
  if (registry.getEntity(FILE_REF_ENTITY_NAME) === undefined) return undefined;
  const pending = await selectMany<Record<string, unknown>>(db, fileRefsTable, {
    insertedById: subject.userId,
    entityId: null,
  });
  const fileFieldKeys = pendingFieldKeys(sweep);
  let firstFailure: FileSweepError | undefined;
  for (const fileRef of pending) {
    // skip: not uploaded for a registered entity file field (config, server-made, unknown origin)
    if (!fileFieldKeys.has(pendingFieldKey(fileRef["entityType"], fileRef["fieldName"]))) continue;
    // Not `??= await`: that would stop purging the user's other uploads after the first failure.
    const failure = await purgePendingFileRef(sweep, fileRef);
    firstFailure ??= failure;
  }
  return firstFailure;
}

async function purgePendingFileRef(
  sweep: Sweep,
  fileRef: Record<string, unknown>,
): Promise<FileSweepError | undefined> {
  const { db, fileHolders } = sweep;
  const tenantId = parseTenantId(fileRef["tenantId"]);
  const fileRefId = String(fileRef["id"]);
  const storageKey = fileRef["storageKey"];
  // skip: a ref without tenant or key has no bytes this sweep could address
  if (tenantId === null || typeof storageKey !== "string" || storageKey === "") return undefined;
  // skip: a record still uses this file
  if (await isFileRefHeldByRecord(db, fileHolders, tenantId, fileRefId)) return undefined;

  const fail = (outcome: FileRefPurgeOutcome) =>
    sweepFailureOf(sweep, tenantId, outcome, FILE_REF_ENTITY_NAME);
  const deleteBytes = await sweep.resolveDeleteBytes(tenantId);
  if (deleteBytes === undefined) return fail("missing_file_storage");
  if ((await deleteBytesFailingClosed(deleteBytes, storageKey)).length > 0) {
    return fail("file_delete_failed");
  }
  const forgotten = await systemWriterFor(db, tenantId).forgetFileRef(fileRefId);
  return forgotten ? undefined : fail("file_delete_failed");
}
