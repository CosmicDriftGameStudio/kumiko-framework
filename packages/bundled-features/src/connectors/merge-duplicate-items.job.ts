import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { JobContext } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { deleteInboundItem } from "./delete-inbound-item.ts";
import { moveInboundItem } from "./move-inbound-item.ts";
import { inboundItemExecutor, inboundItemTable } from "./schema/inbound-item.ts";
import { deletingFolderIds } from "./stored-bytes.ts";

type ItemRow = {
  readonly id: string;
  readonly sha256: string;
  readonly folderId: string | null;
  readonly fileRefId: string | null;
  readonly sizeBytes: number;
  readonly insertedAt: Temporal.Instant;
};

type MergeCounts = { groups: number; deletedItems: number; freedBytes: number };

const ITEM_FIELDS = ["id", "sha256", "folderId", "fileRefId", "sizeBytes", "insertedAt"];

function oldestFirst(a: ItemRow, b: ItemRow): number {
  return Temporal.Instant.compare(a.insertedAt, b.insertedAt) || a.id.localeCompare(b.id);
}

// Older data holds one item per path for the same content. The oldest item stays, takes the path of
// the newest one (what the source has now) and the others are deleted with their bytes.
// Items in a folder being deleted are left to that sweep. Pages are read by sha256 cursor, so a rerun
// after a crash starts over, finds what is left and ends quietly.
export async function mergeDuplicateItemsJob(ctx: JobContext, pageSize: number): Promise<void> {
  const connectors = await selectMany<{ connectorId: string }>(
    ctx.db,
    inboundItemTable,
    {},
    { fields: ["connectorId"], distinctOn: ["connectorId"] },
  );
  for (const { connectorId } of connectors) {
    let after: string | null = null;
    const counts: MergeCounts = { groups: 0, deletedItems: 0, freedBytes: 0 };
    for (;;) {
      const page: readonly ItemRow[] = await selectMany<ItemRow>(
        ctx.db,
        inboundItemTable,
        after === null ? { connectorId } : { connectorId, sha256: { gt: after } },
        { fields: ITEM_FIELDS, orderBy: [{ col: "sha256" }, { col: "id" }], limit: pageSize },
      );
      const last = page.at(-1);
      if (last === undefined) break;
      // A full page may cut the last content's group short: read that group whole.
      const rows =
        page.length < pageSize
          ? page
          : [
              ...page.filter((row) => row.sha256 !== last.sha256),
              ...(await selectMany<ItemRow>(
                ctx.db,
                inboundItemTable,
                { connectorId, sha256: last.sha256 },
                { fields: ITEM_FIELDS },
              )),
            ];
      await mergeGroups(ctx, connectorId, rows, counts);
      after = last.sha256;
    }
    if (counts.groups > 0) {
      // Counts only: paths are personal data and hashes identify files.
      ctx.obs.log.info(
        `[connectors:merge-duplicate-items] connector ${connectorId}: merged ${counts.groups} groups, deleted ${counts.deletedItems} items, freed ${counts.freedBytes} bytes`,
      );
    }
  }
}

async function mergeGroups(
  ctx: JobContext,
  connectorId: string,
  rows: readonly ItemRow[],
  counts: MergeCounts,
): Promise<void> {
  const doomed = new Set(await deletingFolderIds(ctx.db));
  const groups = new Map<string, ItemRow[]>();
  for (const row of rows) {
    if (row.folderId !== null && doomed.has(row.folderId)) continue;
    groups.set(row.sha256, [...(groups.get(row.sha256) ?? []), row]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const [oldest, ...others] = [...group].sort(oldestFirst);
    const newest = others.at(-1);
    if (oldest === undefined || newest === undefined) continue;
    const newestItem = await inboundItemExecutor.detail({ id: newest.id }, ctx.systemUser, ctx.db);
    if (!newestItem) throw new Error(`inbound item ${newest.id} vanished during the merge`);
    const moved = await moveInboundItem(
      ctx.db,
      ctx.systemUser,
      { id: oldest.id, connectorId },
      String(newestItem["relativePath"]),
    );
    if (!moved.isSuccess) throw new Error(`moving inbound item ${oldest.id} failed`);
    for (const duplicate of others) {
      const removed = await deleteInboundItem(ctx, ctx.systemUser, duplicate);
      if (!removed.isSuccess) throw new Error(`deleting inbound item ${duplicate.id} failed`);
      counts.deletedItems += 1;
      counts.freedBytes += duplicate.sizeBytes;
    }
    counts.groups += 1;
  }
}
