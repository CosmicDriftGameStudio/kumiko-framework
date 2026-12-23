import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  defineQueryHandler,
  type HandlerContext,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { failNotFound } from "@cosmicdrift/kumiko-framework/errors";
import { chunk } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { MAX_SEARCH_HITS, MIN_SEARCH_TERM_LENGTH } from "../constants.ts";
import { fileNameOf } from "../path-rules.ts";
import { connectorTable } from "../schema/connector.ts";
import { inboundFolderExecutor, inboundFolderTable } from "../schema/inbound-folder.ts";
import { inboundItemExecutor } from "../schema/inbound-item.ts";
import { deletingFolderIds } from "../stored-bytes.ts";

type Db = HandlerContext["db"];
type FolderRef = {
  readonly id: string;
  readonly connectorId: string;
  readonly idPath: string;
};
type Hit = {
  readonly id: string;
  readonly kind: "folder" | "file";
  readonly name: string;
  readonly connectorId: string;
  // Folder to open on click: the folder itself, or the one a file sits in (null at the device root).
  readonly folderId: string | null;
  readonly path: string;
  readonly totalBytes: number;
};

const PAGE_SIZE = 200;

const matches = (name: string, needle: string): boolean => name.toLowerCase().includes(needle);

type Budget = { remaining: number; truncated: boolean };

// Takes up to `wanted` from the budget of names this search may still decrypt.
function spend(budget: Budget, wanted: number): number {
  const granted = Math.min(wanted, budget.remaining);
  budget.remaining -= granted;
  if (granted < wanted) budget.truncated = true;
  return granted;
}

async function scopeFolders(
  db: Db,
  connectorId: string | undefined,
  view: { readonly id: string; readonly idPath: unknown } | null,
  limit: number,
): Promise<FolderRef[]> {
  const where: Record<string, unknown> = {
    ...(connectorId !== undefined && { connectorId }),
    ...(view && { idPath: { startsWith: `${String(view["idPath"])}${view.id}/` } }),
  };
  const below = await selectMany<FolderRef>(db, inboundFolderTable, where, {
    fields: ["id", "connectorId", "idPath"],
    limit,
  });
  if (!view || connectorId === undefined) return [...below];
  return [{ id: view.id, connectorId, idPath: String(view["idPath"]) }, ...below];
}

async function namesOf(
  db: Db,
  user: SessionUser,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const idBatch of chunk(ids, PAGE_SIZE)) {
    const page = await inboundFolderExecutor.list(
      { filters: [{ field: "id", op: "in", value: idBatch }], limit: idBatch.length },
      user,
      db,
    );
    for (const row of page.rows) names.set(String(row["id"]), String(row["name"]));
  }
  return names;
}

async function fileHits(
  db: Db,
  user: SessionUser,
  scope: {
    readonly connectorId: string | undefined;
    readonly folderIds: readonly string[] | null;
    readonly needle: string;
    readonly budget: Budget;
    readonly doomed: ReadonlySet<string>;
  },
): Promise<Hit[]> {
  const hits: Hit[] = [];
  const base = scope.connectorId
    ? [{ field: "connectorId", op: "eq" as const, value: scope.connectorId }]
    : [];
  const folderBatches = scope.folderIds === null ? [null] : chunk(scope.folderIds, PAGE_SIZE);
  for (const batch of folderBatches) {
    const filters =
      batch === null ? base : [...base, { field: "folderId", op: "in" as const, value: batch }];
    let cursor: string | undefined;
    do {
      const listed = await inboundItemExecutor.list(
        { filters, limit: PAGE_SIZE, cursor },
        user,
        db,
      );
      // Files of a folder being deleted are about to vanish: neither scanned nor shown.
      const rows = listed.rows.filter((row) => !scope.doomed.has(String(row["folderId"])));
      const scanned = spend(scope.budget, rows.length);
      hits.push(...rows.slice(0, scanned).flatMap((row) => fileHitOf(row, scope.needle)));
      cursor = scanned < rows.length ? undefined : (listed.nextCursor ?? undefined);
    } while (cursor !== undefined);
  }
  return hits;
}

function fileHitOf(row: Record<string, unknown>, needle: string): Hit[] {
  const name = fileNameOf(String(row["relativePath"]));
  if (!matches(name, needle)) return [];
  return [
    {
      id: String(row["id"]),
      kind: "file",
      name,
      connectorId: String(row["connectorId"]),
      folderId: typeof row["folderId"] === "string" ? row["folderId"] : null,
      path: "",
      totalBytes: Number(row["sizeBytes"]),
    },
  ];
}

function folderHitsOf(
  names: ReadonlyMap<string, string>,
  needle: string,
  folderById: ReadonlyMap<string, FolderRef>,
): Hit[] {
  return [...names]
    .filter(([, name]) => matches(name, needle))
    .map(([id, name]) => ({
      id,
      kind: "folder" as const,
      name,
      connectorId: folderById.get(id)?.connectorId ?? "",
      folderId: id,
      path: "",
      totalBytes: 0,
    }));
}

// The folders a hit's path runs through; a folder's own name is the hit, so it is not one of them.
function parentIdsOf(hit: Hit, folderById: ReadonlyMap<string, FolderRef>): string[] {
  if (hit.folderId === null) return [];
  const above = folderById.get(hit.folderId)?.idPath.split("/").filter(Boolean) ?? [];
  return hit.kind === "folder" ? above : [...above, hit.folderId];
}

// Path of each hit: device name, then the names of the folders above it.
async function withPaths(
  db: Db,
  user: SessionUser,
  shown: readonly Hit[],
  folders: {
    readonly byId: ReadonlyMap<string, FolderRef>;
    readonly names: ReadonlyMap<string, string>;
  },
): Promise<Hit[]> {
  const { byId, names } = folders;
  const wanted = new Set(shown.flatMap((hit) => parentIdsOf(hit, byId)));
  const missing = [...wanted].filter((id) => !names.has(id));
  const known = new Map([...names, ...(await namesOf(db, user, missing))]);
  const devices = new Map(
    (await selectMany<{ id: string; name: string }>(db, connectorTable, {})).map(
      (device) => [device.id, device.name] as const,
    ),
  );
  return shown.map((hit) => ({
    ...hit,
    path: [
      devices.get(hit.connectorId) ?? "",
      ...parentIdsOf(hit, byId).map((id) => known.get(id) ?? ""),
    ].join(" / "),
  }));
}

export function createInboundSearchQuery(maxNames: number) {
  return defineQueryHandler({
    name: "inbound-search",
    schema: z.object({
      connectorId: z.uuid().optional(),
      folderId: z.uuid().optional(),
      term: z.string().trim().min(MIN_SEARCH_TERM_LENGTH).max(100),
    }),
    access: { roles: access.admin },
    agent: { expose: false },
    description:
      "Finds folders and files by part of their name, ignoring case, in the whole tree or below one folder. The names are encrypted, so they are decrypted and scanned on the server; a search that would scan more names than the limit stops and answers `truncated`.",
    handler: async (query, ctx) => {
      const { connectorId, folderId, term } = query.payload;
      const needle = term.toLowerCase();
      const view =
        folderId === undefined
          ? null
          : await inboundFolderExecutor.detail({ id: folderId }, query.user, ctx.db);
      if (folderId !== undefined && (!view || view.connectorId !== connectorId)) {
        return failNotFound("inbound-folder", folderId);
      }

      const budget: Budget = { remaining: maxNames, truncated: false };
      const doomed = new Set(await deletingFolderIds(ctx.db));
      const scope = (await scopeFolders(ctx.db, connectorId, view, maxNames + 1)).filter(
        (folder) => !doomed.has(folder.id),
      );
      const scanned = spend(budget, scope.length);
      const names = await namesOf(
        ctx.db,
        query.user,
        scope.slice(0, scanned).map((folder) => folder.id),
      );
      const folderById = new Map(scope.map((folder) => [folder.id, folder] as const));

      const hits = [
        ...folderHitsOf(names, needle, folderById),
        ...(await fileHits(ctx.db, query.user, {
          connectorId,
          folderIds: view ? scope.map((folder) => folder.id) : null,
          needle,
          budget,
          doomed,
        })),
      ];
      const rows = await withPaths(ctx.db, query.user, hits.slice(0, MAX_SEARCH_HITS), {
        byId: folderById,
        names,
      });
      return { rows, truncated: budget.truncated || hits.length > MAX_SEARCH_HITS };
    },
  });
}
