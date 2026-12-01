import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createFileRefFromBytes } from "@cosmicdrift/kumiko-framework/files";
import { v5 as uuidv5 } from "uuid";
import * as z from "zod";
import { ensureFolderChain } from "../folder-chain.ts";
import { moveInboundItem } from "../move-inbound-item.ts";
import { inboundItemExecutor } from "../schema/inbound-item.ts";

// Same namespace as aggregate-id.ts; the old formula puts the path into the seed.
const INBOUND_ITEM_NAMESPACE = "c3b6d0a4-5f1e-4d7a-9a52-8e41b7c2f906";
const legacyItemId = (connectorId: string, sha256: string, relativePath: string) =>
  uuidv5(`${connectorId}:${sha256}:${relativePath}`, INBOUND_ITEM_NAMESPACE);

export const ITEM_PROBE_FEATURE = "item-probe-test";
export const ItemProbe = {
  seedLegacy: `${ITEM_PROBE_FEATURE}:write:seed-legacy`,
  moveWithVersion: `${ITEM_PROBE_FEATURE}:write:move-with-version`,
  pathOf: `${ITEM_PROBE_FEATURE}:query:path-of`,
} as const;

// Reads and seeds inbound items through a handler's own db, which tests cannot get from the stack.
export const itemProbeFeature = defineFeature(ITEM_PROBE_FEATURE, (r) => {
  r.requires({ features: ["connectors"] });
  r.writeHandler({
    name: "seed-legacy",
    description: "Test: stores one item the way a version before content identity did.",
    agent: { expose: false },
    schema: z.object({
      connectorId: z.uuid(),
      relativePath: z.string(),
      sha256: z.string(),
      bytes: z.array(z.number().int()),
    }),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) => {
      const { connectorId, relativePath, sha256, bytes } = event.payload;
      const fileRef = await createFileRefFromBytes(ctx, {
        fileName: "legacy.bin",
        mimeType: "application/octet-stream",
        data: Uint8Array.from(bytes),
        backup: false,
      });
      if (!fileRef.isSuccess) return fileRef;
      const chain = await ensureFolderChain(
        connectorId,
        relativePath.split("/").slice(0, -1),
        event.user,
        ctx.db,
      );
      if (!chain.isSuccess) throw new Error("legacy seed: folder chain failed");
      const id = legacyItemId(connectorId, sha256, relativePath);
      const created = await inboundItemExecutor.create(
        {
          id,
          connectorId,
          folderId: chain.folderId,
          fileRefId: fileRef.data.id,
          relativePath,
          sha256,
          sizeBytes: bytes.length,
          sourceModifiedAt: ctx.tz.now(),
        },
        event.user,
        ctx.db,
      );
      if (!created.isSuccess) return created;
      return { isSuccess: true as const, data: { id } };
    },
  });
  r.writeHandler({
    name: "move-with-version",
    description: "Test: moves an item the way the merge job does, bound to the version it read.",
    agent: { expose: false },
    schema: z.object({
      id: z.uuid(),
      connectorId: z.uuid(),
      relativePath: z.string(),
      expectedVersion: z.number().int(),
    }),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) => {
      const { id, connectorId, relativePath, expectedVersion } = event.payload;
      const moved = await moveInboundItem(
        ctx.db,
        event.user,
        { id, connectorId },
        { relativePath, sourceModifiedAt: ctx.tz.now() },
        expectedVersion,
      );
      if (!moved.isSuccess) return moved;
      return { isSuccess: true as const, data: { stale: moved.stale, gone: moved.gone } };
    },
  });
  r.queryHandler({
    name: "path-of",
    description: "Test: the decrypted path and folder of an item.",
    agent: { expose: false },
    schema: z.object({ id: z.uuid() }),
    access: { roles: ["TenantAdmin"] },
    handler: async (query, ctx) => {
      const item = await inboundItemExecutor.detail({ id: query.payload.id }, query.user, ctx.db);
      return item
        ? {
            relativePath: String(item["relativePath"]),
            folderId: item["folderId"] ?? null,
            version: Number(item["version"]),
          }
        : null;
    },
  });
});
