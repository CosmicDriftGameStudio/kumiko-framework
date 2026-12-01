import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  defineWriteHandler,
  type HandlerContext,
} from "@cosmicdrift/kumiko-framework/engine";
import { failNotFound, VERSION_CONFLICT_CODE } from "@cosmicdrift/kumiko-framework/errors";
import {
  createFileRefFromUploadedBytes,
  type UploadedFileBytes,
  uploadFileBytesBeforeTransaction,
} from "@cosmicdrift/kumiko-framework/files";
import type { BeforeTransactionResult } from "@cosmicdrift/kumiko-types/handlers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { inboundItemAggregateId } from "../aggregate-id.ts";
import { CONNECTOR_STATUS, ConnectorErrors, MAX_ID_GENERATIONS } from "../constants.ts";
import { ensureFolderChain } from "../folder-chain.ts";
import { moveInboundItem } from "../move-inbound-item.ts";
import { fileNameOf } from "../path-rules.ts";
import { connectorExecutor } from "../schema/connector.ts";
import { inboundItemExecutor, inboundItemTable } from "../schema/inbound-item.ts";
import { deletingFolderIds, physicalStoredBytes } from "../stored-bytes.ts";

export const ReceiveFileSchema = z.object({
  connectorId: z.uuid(),
  relativePath: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  sourceModifiedAt: z.string().min(1),
  mimeType: z.string().min(1).max(200),
  maxBytes: z.number().int().positive(),
  // Raw bytes stay in-process: a handler payload is JSON on the wire and bytes would not survive it.
  data: z.instanceof(Uint8Array),
});

type ReceiveFilePayload = z.infer<typeof ReceiveFileSchema>;

// An item sitting in a folder that is being deleted does not count as delivered: the sweep removes it.
// Several live items of one content (older data) are possible; the oldest is the one that stays.
async function liveItem(
  payload: ReceiveFilePayload,
  db: HandlerContext["db"],
  doomed: ReadonlySet<string>,
): Promise<{ readonly id: string } | null> {
  const rows = await selectMany<{
    id: string;
    folderId: string | null;
    insertedAt: Temporal.Instant;
  }>(
    db,
    inboundItemTable,
    { connectorId: payload.connectorId, sha256: payload.sha256 },
    { fields: ["id", "folderId", "insertedAt"] },
  );
  const live = rows
    .filter((row) => row.folderId === null || !doomed.has(row.folderId))
    .sort(
      (a, b) => Temporal.Instant.compare(a.insertedAt, b.insertedAt) || a.id.localeCompare(b.id),
    );
  return live[0] ?? null;
}

async function answerKnownContent(
  payload: ReceiveFilePayload,
  liveId: string,
  user: Parameters<typeof moveInboundItem>[1],
  db: Parameters<typeof moveInboundItem>[0],
) {
  const moved = await moveInboundItem(
    db,
    user,
    { id: liveId, connectorId: payload.connectorId },
    {
      relativePath: payload.relativePath,
      sourceModifiedAt: Temporal.Instant.from(payload.sourceModifiedAt),
    },
  );
  // Deleted between the lookup and the move: nothing is stored, the satellite sends it again.
  if (moved.isSuccess && moved.gone) {
    return unprocessable(ConnectorErrors.uploadVanished, "errors.connectors.uploadNotPrepared");
  }
  // A conflict that outlasts the retries in moveInboundItem or comes from the folder chain stored
  // nothing: the route would answer it as a duplicate, so it asks the satellite to deliver again.
  if (!moved.isSuccess) {
    return moved.error.code === VERSION_CONFLICT_CODE
      ? unprocessable(ConnectorErrors.uploadVanished, "errors.connectors.uploadNotPrepared")
      : moved;
  }
  return { isSuccess: true as const, data: { id: liveId, duplicate: true } };
}

// Duplicate is a success with `duplicate: true`: a satellite that retries after a lost response
// must end up with the same item, not an error.
export function createReceiveFileWrite(maxStoredBytes: number) {
  return defineWriteHandler({
    name: "receive-file",
    schema: ReceiveFileSchema,
    access: { roles: access.system },
    agent: { expose: false },
    beforeTransactionWhenNested: "skip",
    description:
      "Internal: stores one delivered file as a file reference plus an inbound item, keyed by connector and hash. The same content again stores nothing; a new path moves the existing item there.",
    // ponytail: a crash between the byte write and the commit leaves an orphan blob without FileRef; the files upload-ledger sweep removes it after its grace period.
    // No entityType on the upload: the pending-upload sweep only touches uploads naming a form field, so these FileRefs are never swept.
    // The bytes are written before the transaction so a slow file store never holds a connection;
    // a file already delivered skips the write altogether (prepared stays null).
    beforeTransaction: async (
      event,
      ctx,
    ): Promise<BeforeTransactionResult<UploadedFileBytes | null>> => {
      const { payload } = event;
      const doomed = new Set(await deletingFolderIds(ctx.db));
      if ((await liveItem(payload, ctx.db, doomed)) !== null) {
        return { isSuccess: true, data: null };
      }
      // ponytail: sum then store without a lock, so parallel uploads can overshoot the quota by their combined size; the per-file cap and the upload rate limit bound that
      if ((await physicalStoredBytes(ctx.db)) + payload.data.byteLength > maxStoredBytes) {
        return unprocessable(
          ConnectorErrors.storageQuotaExceeded,
          "errors.connectors.storageQuotaExceeded",
        );
      }
      return uploadFileBytesBeforeTransaction(ctx, {
        // Customer data the satellite can deliver again, so it stays out of the offsite backup.
        backup: false,
        fileName: fileNameOf(payload.relativePath),
        mimeType: payload.mimeType,
        data: payload.data,
        maxSize: payload.maxBytes,
      });
    },
    handler: async (event, ctx) => {
      const { payload } = event;
      const connector = await connectorExecutor.detail(
        { id: payload.connectorId },
        event.user,
        ctx.db,
      );
      if (!connector) return failNotFound("connector", payload.connectorId);
      if (connector.status !== CONNECTOR_STATUS.active) {
        return unprocessable(
          ConnectorErrors.connectorRevoked,
          "errors.connectors.connectorRevoked",
        );
      }
      const doomed = new Set(await deletingFolderIds(ctx.db));
      const live = await liveItem(payload, ctx.db, doomed);
      if (live !== null) return answerKnownContent(payload, live.id, event.user, ctx.db);
      // Delivered and deleted again between the byte check and here: nothing was written, the satellite sends it again.
      if (event.prepared === null) {
        return unprocessable(ConnectorErrors.uploadVanished, "errors.connectors.uploadNotPrepared");
      }
      const fileRef =
        event.prepared === undefined
          ? undefined
          : await createFileRefFromUploadedBytes(ctx, event.prepared);
      if (fileRef === undefined) {
        return unprocessable(
          ConnectorErrors.uploadNotPrepared,
          "errors.connectors.uploadNotPrepared",
        );
      }
      if (!fileRef.isSuccess) return fileRef;
      const folders = payload.relativePath.split("/").slice(0, -1);
      const chain = await ensureFolderChain(payload.connectorId, folders, event.user, ctx.db);
      if (!chain.isSuccess) return { isSuccess: false as const, error: chain.error };
      // A forgotten item leaves its stream unusable (create conflicts, nothing to read): the next generation takes the file.
      for (let generation = 0; generation < MAX_ID_GENERATIONS; generation += 1) {
        const id = inboundItemAggregateId(payload.connectorId, payload.sha256, generation);
        const existing = await inboundItemExecutor.detail({ id }, event.user, ctx.db);
        if (existing && doomed.has(String(existing["folderId"]))) continue;
        // A live item makes the create below conflict; the failure rolls this upload (and its fileRef) back.
        const created = await inboundItemExecutor.create(
          {
            id,
            connectorId: payload.connectorId,
            folderId: chain.folderId,
            fileRefId: fileRef.data.id,
            relativePath: payload.relativePath,
            sha256: payload.sha256,
            sizeBytes: payload.data.byteLength,
            sourceModifiedAt: Temporal.Instant.from(payload.sourceModifiedAt),
          },
          event.user,
          ctx.db,
        );
        if (created.isSuccess) return { isSuccess: true as const, data: { id, duplicate: false } };
        // A parallel delivery of the same file won: the route turns this code into the duplicate answer.
        if (await inboundItemExecutor.detail({ id }, event.user, ctx.db)) return created;
      }
      return unprocessable(
        ConnectorErrors.uploadNotPrepared,
        "errors.connectors.uploadNotPrepared",
      );
    },
  });
}
