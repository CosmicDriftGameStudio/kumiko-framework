import * as z from "zod";
import { tenantDbRunner } from "../db/tenant-db-runner.ts";
import { defineWriteHandler } from "../engine/index.ts";
import { AccessDeniedError, NotFoundError, UnprocessableError } from "../errors/index.ts";
import { assertIrreversibleOperationAllowed } from "../pipeline/irreversible-operation-gate.ts";
import { generateId } from "../utils/index.ts";
import {
  deletedFileOwnerOf,
  deletedFileRights,
  FILE_PURGE_ROLES,
  loadDeletedFileRow,
} from "./deleted-file-access.ts";
import { deletedFileRightsContextOf } from "./deleted-file-handler-context.ts";
import { FILE_REF_ENTITY_NAME } from "./file-ref-entity.ts";
import { purgeFileRef } from "./purge-file-ref.ts";
import { collectSingleFileHolders, findOtherHolder } from "./purge-row-file-refs.ts";
import { lockSourceRow } from "./rebind-file-ref.ts";
import { findImplicitEntityTable } from "./record-write-check.ts";

export const FILE_PURGED_EVENT = "file-purged";
const FILE_PURGE_AGGREGATE_TYPE = "file-purge";

export const filePurgedSchema = z.object({
  entityType: z.string().min(1),
  entityId: z.string().min(1),
  fieldName: z.string().nullable(),
  reason: z.string().min(10),
  purgedBy: z.string().min(1),
  // Which file it was, without its name: ids and times only.
  size: z.number().int().nonnegative(),
  uploadedAt: z.string(),
  uploadedBy: z.string().nullable(),
  removedAt: z.string(),
  removedBy: z.string().nullable(),
});

function userIdOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export const purgeFileWrite = defineWriteHandler({
  name: "purge-file",
  schema: z.object({ fileRefId: z.uuid(), reason: z.string().trim().min(10).max(500) }),
  access: { roles: FILE_PURGE_ROLES },
  // No undo: the bytes are gone, so no assistant may reach it.
  agent: { expose: false, risk: "high" },
  description:
    "Irreversibly deletes a removed file of a record with its derivatives, ahead of the retention period, and records who did it and why.",
  handler: async ({ payload: { fileRefId, reason }, user }, ctx) => {
    assertIrreversibleOperationAllowed("purge-file");
    const found = await loadDeletedFileRow(ctx.db, fileRefId, user.tenantId);
    const owner = found && deletedFileOwnerOf(found);
    if (owner === undefined) throw new NotFoundError(FILE_REF_ENTITY_NAME, fileRefId);
    await lockSourceRow(ctx, owner);
    const row = await loadDeletedFileRow(ctx.db, fileRefId, user.tenantId);
    const rights = row && (await deletedFileRights(deletedFileRightsContextOf(ctx), row, user));
    if (!row || !rights) throw new NotFoundError(FILE_REF_ENTITY_NAME, fileRefId);
    if (!rights.canPurge) throw new AccessDeniedError({ message: "purge-file: admins only" });
    const { entityType, entityId, fieldName } = rights.owner;

    const table = findImplicitEntityTable(ctx.registry, entityType);
    const holder =
      table &&
      (await findOtherHolder(
        {
          db: tenantDbRunner(ctx.db),
          tenantId: user.tenantId,
          table,
          fileHolders: collectSingleFileHolders(ctx.registry),
          row: { id: entityId },
          // The record's own field may still name the removed id; every other holder keeps the file.
          ...(fieldName !== null && { fieldNames: [fieldName] }),
        },
        fileRefId,
      ));
    if (holder !== undefined) {
      throw new UnprocessableError("file_still_in_use", { i18nKey: "errors.file.stillInUse" });
    }

    // Logged first: a failing append must not leave the bytes gone and nothing recorded. A purge
    // that fails afterwards rolls the event back.
    await ctx.events.unsafeAppend({
      aggregateId: generateId(),
      aggregateType: FILE_PURGE_AGGREGATE_TYPE,
      type: `files:event:${FILE_PURGED_EVENT}`,
      payload: {
        entityType,
        entityId,
        fieldName,
        reason,
        purgedBy: user.id,
        size: Number(row["size"]),
        uploadedAt: String(row["insertedAt"]),
        uploadedBy: userIdOrNull(row["insertedById"]),
        removedAt: String(row["deletedAt"]),
        removedBy: userIdOrNull(row["deletedById"]),
      },
      expectedVersion: 0,
    });
    const outcome = await purgeFileRef({ db: ctx.db, user, files: ctx.services.files }, fileRefId);
    if (outcome.kind !== "purged") {
      throw new UnprocessableError("not_purged", { i18nKey: "errors.file.notPurged" });
    }
    return { isSuccess: true as const, data: { id: fileRefId } };
  },
});
