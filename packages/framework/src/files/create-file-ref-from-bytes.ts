import type { BeforeTransactionResult, WriteResult } from "@cosmicdrift/kumiko-types/handlers";
import { fetchOne, runnerCanBeginTransaction } from "../db/query.ts";
import type { TenantDb } from "../db/tenant-db.ts";
import { tenantDbRunner } from "../db/tenant-db-runner.ts";
import type { Registry, SessionUser } from "../engine/types/index.ts";

import {
  FrameworkReasons,
  InternalError,
  UnprocessableError,
  writeFailure,
} from "../errors/index.ts";
import {
  type CreatedFileRef,
  createFileRefRow,
  DEFAULT_MAX_UPLOAD_SIZE,
  storeFileAsFileRef,
  storeStreamAsFileRef,
  type UploadedFileBytes,
  writeAcceptedFileBytes,
} from "./create-file-ref.ts";
import type { FileContext } from "./file-handle.ts";
import { fileRefsTable } from "./file-ref-table.ts";
import { readFilesRouteOptions } from "./file-routes.ts";
import { assertSafeStorageKey, isOwnUploadKey } from "./types.ts";

export type { CreatedFileRef, UploadedFileBytes };

// `services` mirrors HandlerContext and JobContext, so those pass straight in. A flat `files`
// member would be optional here and silently read undefined on a context that moved it.
export type CreateFileRefContext = {
  readonly db: TenantDb;
  readonly services: { readonly files?: FileContext | undefined };
  readonly registry: Registry;
  readonly user: SessionUser;
};

export type CreateFileRefInput = {
  readonly fileName: string;
  readonly mimeType: string;
  readonly data: Uint8Array;
  readonly attachTo?: {
    readonly entityType: string;
    readonly fieldName: string;
    /** File sub-field of the embedded `fieldName`, like POST /files' `subField` part. */
    readonly subField?: string;
    readonly entityId?: string;
  };
  /** Byte limit replacing the configured default upload limit; a file field's own maxSize still applies first. */
  readonly maxSize?: number;
  /** `false` keeps the bytes out of the offsite backup: the key lives under `nobackup/<tenant>/`, and tenant destroy still removes it. */
  readonly backup?: false;
};

function defaultUploadLimit(
  registry: Registry,
  input: Pick<CreateFileRefInput, "maxSize">,
): string | number {
  return input.maxSize ?? readFilesRouteOptions(registry).maxUploadSize ?? DEFAULT_MAX_UPLOAD_SIZE;
}

// The handler context has no HTTP/job/seed marker to name, so the message states the actual
// cause: the dispatcher's AppContext carries no file-provider resolver.
export function filesUnavailableMessage(caller: string): string {
  return `${caller}: ctx.services.files is unavailable because no file-provider resolver is wired on this dispatcher context. Mount a file-provider-* feature and build the dispatcher context with withFileProviderResolver (HTTP, job and seed dispatchers each need it)`;
}

// Server-side counterpart of POST /files for handlers/jobs that produce bytes
// themselves (generated PDFs, exports). Same validation, storage layout and
// fileRef.created event as an upload; the tenant is always ctx.user.tenantId.
export async function createFileRefFromBytes(
  ctx: CreateFileRefContext,
  input: CreateFileRefInput,
): Promise<WriteResult<CreatedFileRef>> {
  const { files } = ctx.services;
  if (!files) {
    return writeFailure(
      new InternalError({
        message: filesUnavailableMessage("createFileRefFromBytes"),
      }),
    );
  }
  const outcome = await storeFileAsFileRef(
    {
      user: ctx.user,
      tenantDb: ctx.db,
      rowInOwnTransaction: runnerCanBeginTransaction(tenantDbRunner(ctx.db)),
      registry: ctx.registry,
      attachTargets: "entities-and-read-models",
      defaultMaxUploadSize: defaultUploadLimit(ctx.registry, input),
      writeBytes: (key, data, mimeType) => files.writeUploadBytes(key, data, mimeType),
      deleteBytes: async (key) => {
        await files.ref(key).delete();
        await files.forgetUploadBytes(key);
      },
    },
    {
      fileName: input.fileName,
      declaredMimeType: input.mimeType,
      data: input.data,
      entityType: input.attachTo?.entityType,
      entityId: input.attachTo?.entityId,
      fieldName: input.attachTo?.fieldName,
      subField: input.attachTo?.subField,
      backup: input.backup,
    },
  );
  switch (outcome.kind) {
    case "created":
      return { isSuccess: true, data: outcome.fileRef };
    case "rejected":
      return fileRejectedFailure(outcome.error);
    case "failed":
      return outcome.failure;
    case "target-locked":
      // Only the HTTP route supplies the lock re-check, so this path cannot produce it.
      return writeFailure(
        new InternalError({ message: "createFileRefFromBytes: unexpected target-locked outcome" }),
      );
  }
}

export type CreateFileRefFromStreamInput = Omit<CreateFileRefInput, "data"> & {
  /** Consumed once, chunk by chunk. The size is counted while writing; `maxSize` still applies, and the content checks see only the first 64 KiB. */
  readonly stream: ReadableStream<Uint8Array>;
};

// Streaming counterpart of createFileRefFromBytes for files too big to hold in memory (exports of
// large videos): same validation, storage layout and fileRef.created event, but the bytes go
// through the provider's writeStream. A file over `maxSize` is rejected and its partial bytes
// removed.
export async function createFileRefFromStream(
  ctx: CreateFileRefContext,
  input: CreateFileRefFromStreamInput,
): Promise<WriteResult<CreatedFileRef>> {
  const { files } = ctx.services;
  if (!files) {
    return writeFailure(
      new InternalError({ message: filesUnavailableMessage("createFileRefFromStream") }),
    );
  }
  const outcome = await storeStreamAsFileRef(
    {
      user: ctx.user,
      tenantDb: ctx.db,
      rowInOwnTransaction: runnerCanBeginTransaction(tenantDbRunner(ctx.db)),
      registry: ctx.registry,
      attachTargets: "entities-and-read-models",
      defaultMaxUploadSize: defaultUploadLimit(ctx.registry, input),
      writeStream: (key, source, mimeType) => files.writeUploadStream(key, source, mimeType),
      deleteBytes: async (key) => {
        await files.ref(key).delete();
        await files.forgetUploadBytes(key);
      },
    },
    {
      fileName: input.fileName,
      declaredMimeType: input.mimeType,
      stream: input.stream,
      entityType: input.attachTo?.entityType,
      entityId: input.attachTo?.entityId,
      fieldName: input.attachTo?.fieldName,
      subField: input.attachTo?.subField,
      backup: input.backup,
    },
  );
  switch (outcome.kind) {
    case "created":
      return { isSuccess: true, data: outcome.fileRef };
    case "rejected":
      return fileRejectedFailure(outcome.error);
    case "failed":
      return outcome.failure;
    case "target-locked":
      return writeFailure(
        new InternalError({ message: "createFileRefFromStream: unexpected target-locked outcome" }),
      );
  }
}

export type UploadFileBytesContext = Pick<
  CreateFileRefContext,
  "db" | "services" | "registry" | "user"
>;

function fileRejectedFailure(error: string) {
  return writeFailure(
    new UnprocessableError(FrameworkReasons.fileRejected, { details: { error } }),
  );
}

// Pre-transaction half of createFileRefFromBytes: validates and writes the binary while no
// transaction holds a connection. Pair it with createFileRefFromUploadedBytes inside the handler.
// A crash between this phase and the commit leaves the bytes in storage; the upload ledger sweep
// removes them after its grace period.
export async function uploadFileBytesBeforeTransaction(
  ctx: UploadFileBytesContext,
  input: CreateFileRefInput,
): Promise<BeforeTransactionResult<UploadedFileBytes>> {
  const { files } = ctx.services;
  if (!files) {
    return writeFailure(
      new InternalError({
        message: filesUnavailableMessage("uploadFileBytesBeforeTransaction"),
      }),
    );
  }
  const outcome = await writeAcceptedFileBytes(
    {
      user: ctx.user,
      registry: ctx.registry,
      attachTargets: "entities-and-read-models",
      defaultMaxUploadSize: defaultUploadLimit(ctx.registry, input),
      writeBytes: (key, data, mimeType) => files.writeUploadBytes(key, data, mimeType),
    },
    {
      fileName: input.fileName,
      declaredMimeType: input.mimeType,
      data: input.data,
      entityType: input.attachTo?.entityType,
      entityId: input.attachTo?.entityId,
      fieldName: input.attachTo?.fieldName,
      subField: input.attachTo?.subField,
      backup: input.backup,
    },
  );
  if (outcome.kind === "rejected") return fileRejectedFailure(outcome.error);

  const { uploaded } = outcome;
  return {
    isSuccess: true,
    data: uploaded,
    // Also runs after a failed COMMIT whose outcome is unknown: a committed row must keep its binary.
    release: async () => {
      const committedRow = await fetchOne(ctx.db, fileRefsTable, {
        storageKey: uploaded.storageKey,
      });
      // skip: a committed row owns the bytes, the commit already took the ledger entry
      if (committedRow) return;
      await files.ref(uploaded.storageKey).delete();
      await files.forgetUploadBytes(uploaded.storageKey);
    },
  };
}

// Transaction half: creates the fileRef row for bytes uploadFileBytesBeforeTransaction wrote.
export async function createFileRefFromUploadedBytes(
  ctx: Pick<CreateFileRefContext, "db" | "user">,
  uploaded: UploadedFileBytes,
): Promise<WriteResult<CreatedFileRef>> {
  if (!isOwnUploadKey(ctx.user.tenantId, uploaded.storageKey)) {
    return writeFailure(
      new InternalError({
        message: "createFileRefFromUploadedBytes: storageKey is outside the caller's tenant prefix",
      }),
    );
  }
  try {
    assertSafeStorageKey(uploaded.storageKey);
  } catch (error) {
    return writeFailure(
      new InternalError({
        message: "createFileRefFromUploadedBytes: unsafe storageKey",
        ...(error instanceof Error && { cause: error }),
      }),
    );
  }
  const row = await createFileRefRow({ user: ctx.user, tenantDb: ctx.db }, uploaded);
  return "failure" in row ? row.failure : { isSuccess: true, data: row.fileRef };
}
