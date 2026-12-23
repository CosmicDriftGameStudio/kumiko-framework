import {
  createEventStoreExecutor,
  type WhereObject,
} from "@cosmicdrift/kumiko-framework/db";
import { deleteFileRefBytes } from "@cosmicdrift/kumiko-framework/derivatives";
import type { EntityId } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import {
  type FileContext,
  type FileRefOwner,
  fileRefEntity,
  fileRefsTable,
  planFileFields,
  purgeRowFileRefs,
  rebindFileRef,
} from "@cosmicdrift/kumiko-framework/files";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { errorKindOf } from "../shared/index.ts";
import {
  countSucceededRows,
  type EntitySweep,
  purgeMatchingRows,
  type RowPage,
  reportSkipOncePerEntity,
} from "./entity-sweep.ts";
import { forgetRowFailingClosed } from "./forget-row.ts";

const log = createFallbackLogger("data-retention");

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

type FileRowPurge = {
  readonly entityExecutor: ReturnType<typeof createEventStoreExecutor>;
  readonly fileRefExecutor: ReturnType<typeof createEventStoreExecutor>;
  readonly deleteWithoutFileStorage: boolean;
  readonly onSkip: (
    reason: "missing_file_storage" | "file_delete_failed" | "hard_delete_failed",
  ) => void;
};

function bytesDeleter(
  files: FileContext | undefined,
  deleteWithoutFileStorage: boolean,
  logContext: string,
) {
  if (files) return (key: string) => deleteFileFailingClosed(key, files, logContext);
  if (!deleteWithoutFileStorage) return undefined;
  return async () => {
    log.warn(`${logContext} no file storage wired, bytes of a stored file are not deleted`);
    return [];
  };
}

function fileRefRebinder({ tdb, registry, systemUser }: EntitySweep, logContext: string) {
  return async (fileRefId: string, from: FileRefOwner, to: FileRefOwner): Promise<boolean> => {
    try {
      const outcome = await rebindFileRef(
        { db: tdb, registry, user: systemUser },
        { fileRefId, from, to },
      );
      return outcome === "rebound";
    } catch (error) {
      log.warn(
        `${logContext} rebind of fileRef=${fileRefId} to ${to.entityType}/${to.entityId}.${to.fieldName} failed, row skipped: ${errorKindOf(error)}`,
      );
      return false;
    }
  };
}

async function purgeHardDeleteRowWithFiles(
  sweep: EntitySweep,
  purge: FileRowPurge,
  rowId: EntityId,
  row: Record<string, unknown>,
): Promise<boolean> {
  const { db, tenantId, entityName, entity, files, systemUser, tdb } = sweep;
  const logContext = `tenant=${tenantId} entity=${entityName} row=${String(rowId)}`;
  const outcome = await purgeRowFileRefs({
    db,
    tenantId,
    entityName,
    entity,
    table: sweep.table,
    fileHolders: sweep.fileHolders,
    row,
    deleteBytes: bytesDeleter(files, purge.deleteWithoutFileStorage, logContext),
    fileRefForget: async (fileRefId) =>
      (await purge.fileRefExecutor.forget({ id: fileRefId }, systemUser, tdb)).isSuccess,
    fileRefRebind: fileRefRebinder(sweep, logContext),
    onBytesDeleteFailed: (failedKeys) => {
      log.warn(`hardDelete ${logContext} storage delete failed for ${failedKeys.length} file(s)`);
    },
  });
  if (outcome !== "purged") {
    purge.onSkip(outcome);
    return false;
  }
  return (
    await forgetRowFailingClosed({ ...sweep, executor: purge.entityExecutor, rowId, row }, () =>
      purge.onSkip("hard_delete_failed"),
    )
  ).isSuccess;
}

// A tenant being destroyed has nothing left to keep file bytes for; with deleteWithoutFileStorage
// its rows go anyway, otherwise the destruction would wait forever for a provider that is not coming.
export async function hardDeleteMatchingRows(
  sweep: EntitySweep,
  where: WhereObject,
  deleteWithoutFileStorage: boolean,
): Promise<number> {
  const { table, entity, entityName, batchLimit, budget, skipped } = sweep;
  const page: RowPage = { db: sweep.db, table, where, batchLimit, budget };
  const executor = createEventStoreExecutor(table, entity, { entityName });
  const filePlan = planFileFields(entity.fields);
  if (filePlan.singleFields.length === 0 && filePlan.multiFields.length === 0) {
    return await purgeMatchingRows(page, (id) =>
      forgetRowFailingClosed({ ...sweep, executor, rowId: id, row: { id } }, () =>
        reportSkipOncePerEntity(skipped, entityName, "hard_delete_failed"),
      ),
    );
  }

  const purge: FileRowPurge = {
    entityExecutor: executor,
    fileRefExecutor: createEventStoreExecutor(fileRefsTable, fileRefEntity, {
      entityName: "fileRef",
    }),
    deleteWithoutFileStorage,
    onSkip: (reason) => reportSkipOncePerEntity(skipped, entityName, reason),
  };
  // Full rows (not just ids), so the file-field values are available.
  return await countSucceededRows<Record<string, unknown>>(
    page,
    (row) => {
      const id = row["id"];
      if (typeof id !== "string" && typeof id !== "number") {
        throw new InternalError({
          message: `data-retention: ${entityName} row has no usable id (got ${typeof id})`,
        });
      }
      return id;
    },
    async (rowId, row) => {
      const isSuccess = await budget.run(() =>
        purgeHardDeleteRowWithFiles(sweep, purge, rowId, row),
      );
      return { isSuccess: isSuccess === true };
    },
  );
}
