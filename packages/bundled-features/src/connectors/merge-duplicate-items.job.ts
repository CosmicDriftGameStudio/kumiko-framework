import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { JobContext } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { deleteInboundItem } from "./delete-inbound-item.ts";
import { moveInboundItem } from "./move-inbound-item.ts";
import { inboundItemExecutor, inboundItemTable } from "./schema/inbound-item.ts";
import { deletingFolderIds } from "./stored-bytes.ts";

type ItemRow = {
  readonly id: string;
  readonly version: number;
  readonly sha256: string;
  readonly folderId: string | null;
  readonly fileRefId: string | null;
  readonly sizeBytes: number;
  readonly insertedAt: Temporal.Instant;
  // Set by the first update; a moved or renamed item is newer than its created event says.
  readonly modifiedAt: Temporal.Instant | null;
  readonly sourceModifiedAt: Temporal.Instant;
};

type MergeCounts = { groups: number; deletedItems: number; freedBytes: number };

const MAX_GROUP_ATTEMPTS = 3;

const ITEM_FIELDS = [
  "id",
  "version",
  "sha256",
  "folderId",
  "fileRefId",
  "sizeBytes",
  "insertedAt",
  "modifiedAt",
  "sourceModifiedAt",
];

function oldestFirst(a: ItemRow, b: ItemRow): number {
  return Temporal.Instant.compare(a.insertedAt, b.insertedAt) || a.id.localeCompare(b.id);
}

const lastTouched = (row: ItemRow): Temporal.Instant => row.modifiedAt ?? row.insertedAt;

function mostRecentlyTouched(a: ItemRow, b: ItemRow): number {
  return Temporal.Instant.compare(lastTouched(a), lastTouched(b)) || a.id.localeCompare(b.id);
}

// Older data holds one item per path for the same content. The oldest item stays, takes the path of
// the most recently touched one (what the source delivered last, also when a delivery moved an item
// before this ran) and the others are deleted with their bytes.
// An item that vanishes meanwhile (a parallel run, a delete) counts as done: its group is skipped.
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
    await mergeConnector(ctx, connectorId, pageSize);
  }
}

async function mergeConnector(ctx: JobContext, connectorId: string, pageSize: number) {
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
            ...(await readContentRows(ctx, connectorId, last.sha256)),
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

function readContentRows(
  ctx: JobContext,
  connectorId: string,
  sha256: string,
): Promise<readonly ItemRow[]> {
  return selectMany<ItemRow>(
    ctx.db,
    inboundItemTable,
    { connectorId, sha256 },
    { fields: ITEM_FIELDS },
  );
}

// Items in a folder being deleted are left to that sweep.
async function outsideDeletingFolders(
  ctx: JobContext,
  readRows: () => Promise<readonly ItemRow[]> | readonly ItemRow[],
): Promise<readonly ItemRow[]> {
  const doomed = new Set(await deletingFolderIds(ctx.db));
  const rows = await readRows();
  return rows.filter((row) => row.folderId === null || !doomed.has(row.folderId));
}

async function mergeGroups(
  ctx: JobContext,
  connectorId: string,
  rows: readonly ItemRow[],
  counts: MergeCounts,
): Promise<void> {
  const eligible = await outsideDeletingFolders(ctx, () => rows);
  for (const [sha256, group] of Map.groupBy(eligible, (row) => row.sha256)) {
    if (group.length >= 2) await mergeOneGroup(ctx, connectorId, sha256, counts);
  }
}

// The page was read some groups ago, so the group is read again right before it is merged: an item
// deleted, moved or put into a deleting folder since then must not decide what gets deleted.
// A delivery that still moves the oldest item between that read and the move makes the move stale;
// the group is then judged again on fresh rows instead of overwriting the newer path.
async function mergeOneGroup(
  ctx: JobContext,
  connectorId: string,
  sha256: string,
  counts: MergeCounts,
): Promise<void> {
  for (let attempt = 0; attempt < MAX_GROUP_ATTEMPTS; attempt += 1) {
    const group = await outsideDeletingFolders(ctx, () =>
      readContentRows(ctx, connectorId, sha256),
    );
    if (group.length < 2) return;
    const [oldest, ...others] = [...group].sort(oldestFirst);
    const target = [...group].sort(mostRecentlyTouched).at(-1);
    if (oldest === undefined || target === undefined) return;
    const takenOver = await takeOverPath(ctx, connectorId, oldest, target);
    if (takenOver === "gone") return;
    if (takenOver === "stale") continue;
    await deleteDuplicates(ctx, others, counts);
    counts.groups += 1;
    return;
  }
}

// "ready" means the oldest item exists and carries the path of the most recently touched one.
async function takeOverPath(
  ctx: JobContext,
  connectorId: string,
  oldest: ItemRow,
  target: ItemRow,
): Promise<"ready" | "gone" | "stale"> {
  if (target.id === oldest.id) {
    const existing = await inboundItemExecutor.detail({ id: oldest.id }, ctx.systemUser, ctx.db);
    return existing ? "ready" : "gone";
  }
  const targetItem = await inboundItemExecutor.detail({ id: target.id }, ctx.systemUser, ctx.db);
  if (!targetItem) return "gone";
  const moved = await moveInboundItem(
    ctx.db,
    ctx.systemUser,
    { id: oldest.id, connectorId },
    {
      relativePath: String(targetItem["relativePath"]),
      sourceModifiedAt: target.sourceModifiedAt,
    },
    oldest.version,
  );
  if (!moved.isSuccess) throw new Error(`moving inbound item ${oldest.id} failed`);
  if (moved.gone) return "gone";
  return moved.stale ? "stale" : "ready";
}

async function deleteDuplicates(
  ctx: JobContext,
  duplicates: readonly ItemRow[],
  counts: MergeCounts,
): Promise<void> {
  for (const duplicate of duplicates) {
    const removed = await deleteInboundItem(ctx, ctx.systemUser, duplicate);
    if (removed.isSuccess) {
      counts.deletedItems += 1;
      counts.freedBytes += duplicate.sizeBytes;
    } else if (removed.error.code !== "not_found") {
      throw new Error(`deleting inbound item ${duplicate.id} failed`);
    }
  }
}
