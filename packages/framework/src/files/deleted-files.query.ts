import * as z from "zod";
import { findImplicitEntityTable } from "../db/parent-ownership.ts";
import { maskWriteOnlyFields } from "../engine/field-access.ts";
import { defineQueryHandler } from "../engine/index.ts";
import { normalizeAccessEntry, userCanReadFieldRow } from "../engine/ownership.ts";
import { registeredEntityExecutor } from "../engine/registered-entity-executor.ts";
import {
  isUnderRetention,
  readSoftDeleteGraceDays,
  softDeleteGracePeriod,
} from "../engine/soft-delete-cleanup.ts";
import type { HandlerContext, SessionUser } from "../engine/types/index.ts";
import { InternalError, NotFoundError } from "../errors/index.ts";
import { getFileRefExecutor } from "./create-file-ref.ts";
import { deletedFileRights, type RestoreBlocker } from "./deleted-file-access.ts";
import { deletedFileRightsContextOf, userDisplayNamesOf } from "./deleted-file-handler-context.ts";

export type DeletedFileEntry = {
  readonly id: string;
  readonly fieldName: string | null;
  readonly fileName: unknown;
  readonly mimeType: unknown;
  readonly size: unknown;
  readonly insertedAt: unknown;
  readonly insertedById: unknown;
  readonly insertedByName: string | null;
  readonly deletedAt: Temporal.Instant;
  readonly deletedById: unknown;
  readonly deletedByName: string | null;
  readonly purgeAt: Temporal.Instant;
  readonly canRestore: boolean;
  readonly restoreBlockedBy: RestoreBlocker | null;
  readonly canPurge: boolean;
};

// Records are labelled by their first searchable field, as in search and approval requests.
async function recordTitleOf(
  ctx: HandlerContext,
  user: SessionUser,
  entityType: string,
  entityId: string,
): Promise<string | null> {
  const entity = ctx.registry.getEntity(entityType);
  const labelField = ctx.registry.getSearchableFields(entityType)[0];
  const field = labelField === undefined ? undefined : entity?.fields[labelField];
  if (entity === undefined || labelField === undefined || field === undefined) return null;
  const record = await registeredEntityExecutor(ctx.registry, entityType)?.detail(
    { id: entityId },
    user,
    ctx.db,
  );
  if (!record) return null;
  const readRule = normalizeAccessEntry(field.access?.read);
  if (readRule !== undefined && !userCanReadFieldRow(user, readRule, record)) return null;
  const title = maskWriteOnlyFields(entity, { [labelField]: record[labelField] })[labelField];
  return typeof title === "string" && title !== "" ? title : null;
}

export const deletedFilesQuery = defineQueryHandler({
  name: "deleted-files",
  schema: z.object({ entityType: z.string().min(1), entityId: z.uuid() }),
  access: {
    openToAll: {
      reason: "every file is checked against the caller's read and write rights on its record",
    },
  },
  description:
    "Lists the removed files of one record that the caller may restore or delete for good, newest removal first.",
  handler: async ({ payload: { entityType, entityId }, user }, ctx) => {
    const rights = deletedFileRightsContextOf(ctx);
    if (!(await rights.canReadRecord({ entityType, entityId, user }))) {
      throw new NotFoundError(entityType, entityId);
    }
    const graceDays = await readSoftDeleteGraceDays(ctx.config);
    const filters = [
      { field: "entityType", op: "eq" as const, value: entityType },
      { field: "entityId", op: "eq" as const, value: entityId },
    ];
    const rows: Omit<DeletedFileEntry, "insertedByName" | "deletedByName">[] = [];
    let cursor: string | undefined;
    do {
      const page = await getFileRefExecutor().list(
        { filters, limit: 200, ...(cursor !== undefined && { cursor }) },
        user,
        ctx.db,
        { onlyDeleted: true },
      );
      for (const row of page.rows) {
        const allowed = await deletedFileRights(rights, row, user);
        if (allowed === undefined) continue;
        const { deletedAt } = row;
        if (!(deletedAt instanceof Temporal.Instant)) {
          throw new InternalError({
            message: `deleted fileRef ${String(row["id"])} has no deletedAt`,
          });
        }
        rows.push({
          id: String(row["id"]),
          fieldName: allowed.owner.fieldName,
          fileName: row["fileName"],
          mimeType: row["mimeType"],
          size: row["size"],
          insertedAt: row["insertedAt"],
          insertedById: row["insertedById"],
          deletedAt,
          deletedById: row["deletedById"],
          purgeAt: deletedAt.add(softDeleteGracePeriod(graceDays)),
          canRestore: allowed.canRestore,
          restoreBlockedBy: allowed.restoreBlockedBy,
          canPurge: allowed.canPurge,
        });
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    rows.sort((a, b) => Temporal.Instant.compare(b.deletedAt, a.deletedAt));
    const userIds = rows.flatMap((row) =>
      [row.insertedById, row.deletedById].filter((id): id is string => typeof id === "string"),
    );
    const names = await userDisplayNamesOf(ctx, [...new Set(userIds)]);
    const nameOf = (id: unknown): string | null =>
      typeof id === "string" ? (names.get(id) ?? null) : null;
    const entity = ctx.registry.getEntity(entityType);
    return {
      recordTitle: rows.length === 0 ? null : await recordTitleOf(ctx, user, entityType, entityId),
      recordIsRetained:
        entity !== undefined &&
        (await isUnderRetention({
          db: ctx.db,
          registry: ctx.registry,
          tenantId: user.tenantId,
          now: ctx.tz.now(),
          entityName: entityType,
          entity,
          table: findImplicitEntityTable(ctx.registry, entityType),
        })),
      rows: rows.map(
        (row): DeletedFileEntry => ({
          ...row,
          insertedByName: nameOf(row.insertedById),
          deletedByName: nameOf(row.deletedById),
        }),
      ),
    };
  },
});
