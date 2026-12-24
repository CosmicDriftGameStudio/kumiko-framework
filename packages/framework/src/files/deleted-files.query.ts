import * as z from "zod";
import { defineQueryHandler } from "../engine/index.ts";
import { loadRecordLabel } from "../engine/record-label.ts";
import {
  loadRetentionHolds,
  readSoftDeleteGraceDays,
  softDeleteGracePeriod,
} from "../engine/soft-delete-cleanup.ts";
import { InternalError, NotFoundError } from "../errors/index.ts";
import { getFileRefExecutor } from "./create-file-ref.ts";
import { deletedFileRights, type RestoreBlocker } from "./deleted-file-access.ts";
import { deletedFileRightsContextOf, userDisplayNamesOf } from "./deleted-file-handler-context.ts";
import { boundRecordHeld, fileFieldHolderHeld } from "./file-held-by-retention.ts";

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
  /** Null while the record has to be kept: the file then has no expiry date. */
  readonly purgeAt: Temporal.Instant | null;
  readonly canRestore: boolean;
  readonly restoreBlockedBy: RestoreBlocker | null;
  readonly canPurge: boolean;
};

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
    // The same check the cleanup runs before it removes a file.
    const retention = {
      db: ctx.db,
      registry: ctx.registry,
      tenantId: user.tenantId,
      holds: await loadRetentionHolds({
        db: ctx.db,
        registry: ctx.registry,
        tenantId: user.tenantId,
        now: ctx.tz.now(),
      }),
    };
    const filters = [
      { field: "entityType", op: "eq" as const, value: entityType },
      { field: "entityId", op: "eq" as const, value: entityId },
    ];
    const rows: Omit<DeletedFileEntry, "insertedByName" | "deletedByName">[] = [];
    let recordHeld: Promise<boolean> | undefined;
    const heldByRetention = async (fileRefId: string): Promise<boolean> => {
      recordHeld ??= boundRecordHeld(retention, entityType, entityId);
      return (await recordHeld) || (await fileFieldHolderHeld(retention, fileRefId));
    };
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
          purgeAt: (await heldByRetention(String(row["id"])))
            ? null
            : deletedAt.add(softDeleteGracePeriod(graceDays)),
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
    return {
      restoreDays: graceDays,
      recordTitle:
        rows.length === 0
          ? null
          : ((await loadRecordLabel(ctx.registry, ctx.db, user, entityType, entityId)) ?? null),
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
