import * as z from "zod";
import { isFileField } from "../engine/field-helpers.ts";
import { defineWriteHandler } from "../engine/index.ts";
import { RecordLockedError } from "../errors/classes.ts";
import {
  AccessDeniedError,
  InternalError,
  NotFoundError,
  reraiseAsKumikoError,
  UnprocessableError,
} from "../errors/index.ts";
import { getFileRefExecutor } from "./create-file-ref.ts";
import {
  deletedFileOwnerOf,
  deletedFileRights,
  loadDeletedFileRow,
} from "./deleted-file-access.ts";
import { deletedFileRightsContextOf } from "./deleted-file-handler-context.ts";
import { fileRefIdsInField } from "./file-field-slots.ts";
import { FILE_REF_ENTITY_NAME } from "./file-ref-entity.ts";
import { lockSourceRow } from "./rebind-file-ref.ts";
import { findEntityUpdateWrite } from "./record-write-check.ts";

const RESTORE_BLOCKER_KEYS = {
  field_full: "errors.file.restoreFieldFull",
  not_in_a_plain_field: "errors.file.restoreNotInPlainField",
} as const;

export const restoreFileWrite = defineWriteHandler({
  name: "restore-file",
  schema: z.object({ fileRefId: z.uuid() }),
  access: {
    openToAll: { reason: "the handler requires write access to the record that held the file" },
  },
  agent: { expose: false },
  description: "Brings a removed file back into the field of the record it was removed from.",
  handler: async ({ payload: { fileRefId }, user }, ctx) => {
    const found = await loadDeletedFileRow(ctx.db, fileRefId, user.tenantId);
    const owner = found && deletedFileOwnerOf(found);
    if (owner === undefined) throw new NotFoundError(FILE_REF_ENTITY_NAME, fileRefId);
    await lockSourceRow(ctx, owner);
    // Read again: a restore or purge may have committed while this one waited for the lock.
    const row = await loadDeletedFileRow(ctx.db, fileRefId, user.tenantId);
    const rights = row && (await deletedFileRights(deletedFileRightsContextOf(ctx), row, user));
    if (rights === undefined) throw new NotFoundError(FILE_REF_ENTITY_NAME, fileRefId);
    const { entityType, entityId, fieldName } = rights.owner;
    const blocker = rights.restoreBlockedBy;
    if (blocker === "locked") throw new RecordLockedError({ entityName: entityType, entityId });
    if (blocker !== null) {
      throw new UnprocessableError(blocker, { i18nKey: RESTORE_BLOCKER_KEYS[blocker] });
    }
    if (!rights.canRestore || fieldName === null) {
      throw new AccessDeniedError({ message: `restore-file: ${entityType} is not writable` });
    }

    const restored = await getFileRefExecutor().restore({ id: fileRefId }, user, ctx.db);
    if (!restored.isSuccess) throw reraiseAsKumikoError(restored.error);

    const field = ctx.registry.getEntity(entityType)?.fields[fieldName];
    const update = findEntityUpdateWrite(ctx.registry, entityType);
    if (!isFileField(field) || update === undefined) {
      throw new InternalError({
        message: `restore-file: ${entityType}.${fieldName} cannot be saved`,
      });
    }
    const held = fileRefIdsInField(field, rights.entry[fieldName]);
    // DELETE /files/:id leaves the id in the record; then there is nothing to save.
    if (!held.includes(fileRefId)) {
      const isList = field.type === "files" || field.type === "images";
      const saved = await ctx.dispatch.write(update.qn, {
        id: entityId,
        version: rights.entry["version"],
        changes: { [fieldName]: isList ? [...held, fileRefId] : fileRefId },
      });
      // Thrown, not returned: the restore above must roll back with the failed save.
      if (!saved.isSuccess) throw reraiseAsKumikoError(saved.error);
    }
    return { isSuccess: true as const, data: { id: fileRefId } };
  },
});
