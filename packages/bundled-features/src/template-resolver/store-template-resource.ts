import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import type {
  BeforeTransactionContext,
  BeforeTransactionResult,
  ConfigAccessor,
  HandlerContext,
  Registry,
  SessionUser,
  TenantId,
  WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  NotFoundError,
  UnprocessableError,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import {
  type CreateFileRefInput,
  createFileRefFromUploadedBytes,
  type UploadedFileBytes,
  uploadFileBytesBeforeTransaction,
} from "@cosmicdrift/kumiko-framework/files";
import { fileContextForTenant } from "../file-foundation/index.ts";
import {
  extensionForResourceContentType,
  requireForTenant,
  unprocessable,
} from "../shared/index.ts";
import {
  DEFAULT_RESOURCE_MAX_BYTES,
  RESOURCE_MAX_BYTES_CONFIG_KEY,
} from "./handlers/resource-shared.ts";
import { executor } from "./handlers/shared.ts";
import { type LinkedResourceEntry, parseLinkedResourceEntries } from "./linked-resources.ts";
import { normalizeResourceImage } from "./resource-image.ts";
import { type TemplateResourceRow, templateResourcesTable } from "./table.ts";
import { TemplateResolverErrors } from "./web/qualified-names.ts";

export async function readTemplateResourceMaxBytes(
  config: ConfigAccessor | undefined,
  registry: Registry,
): Promise<number> {
  if (config === undefined || registry.getConfigKey(RESOURCE_MAX_BYTES_CONFIG_KEY) === undefined) {
    return DEFAULT_RESOURCE_MAX_BYTES;
  }
  const value = await config(RESOURCE_MAX_BYTES_CONFIG_KEY);
  return typeof value === "number" ? value : DEFAULT_RESOURCE_MAX_BYTES;
}

export type StoredTemplateResource = {
  readonly fileRefId: string;
  readonly key?: string;
  readonly contentType: string;
  readonly width: number;
  readonly height: number;
  readonly size: number;
};

export type PreparedTemplateImage = {
  readonly kind: "image";
  readonly contentType: string;
  readonly width: number;
  readonly height: number;
  readonly size: number;
  readonly upload: UploadedFileBytes;
};

export type PreparedTemplateAttachment = {
  readonly kind: "attachment";
  readonly contentType: string;
  readonly size: number;
  readonly fileName: string;
  readonly upload: UploadedFileBytes;
};

export type PreparedTemplateFile = PreparedTemplateImage | PreparedTemplateAttachment;

export const attachmentInvalid = (code: string): WriteResult<never> =>
  unprocessable(
    TemplateResolverErrors.attachmentInvalid,
    "templateResolver.errors.attachment.invalid",
    {
      code,
    },
  );

function isAttachmentKey(links: Readonly<Record<string, LinkedResourceEntry>>, key: string) {
  const occupant = links[key];
  return occupant !== undefined && typeof occupant !== "string";
}

export type TenantScope<Context extends PrepareContext = PrepareContext> = {
  readonly ctx: Context;
  readonly user: SessionUser;
  readonly tenantId: TenantId;
};

// The upload goes to the target tenant's storage and the release checks that tenant's fileRef rows,
// so both receive the target tenant's db and identity.
export function uploadToTenant(
  { ctx, user, tenantId }: TenantScope,
  input: CreateFileRefInput,
): Promise<BeforeTransactionResult<UploadedFileBytes>> {
  return uploadFileBytesBeforeTransaction(
    {
      db: requireForTenant(ctx, tenantId).db,
      services: { files: fileContextForTenant(ctx, ctx.user.tenantId, tenantId) },
      registry: ctx.registry,
      user: { ...user, tenantId },
    },
    input,
  );
}

export function createFileRefFromPrepared(
  { ctx, user, tenantId }: TenantScope,
  upload: UploadedFileBytes,
) {
  return createFileRefFromUploadedBytes(
    { db: requireForTenant(ctx, tenantId).db, user: { ...user, tenantId } },
    upload,
  );
}

export function saveLinkedResources(
  { ctx, user, tenantId }: TenantScope,
  row: TemplateResourceRow,
  linked: Readonly<Record<string, LinkedResourceEntry>>,
) {
  const { db, streamTenantId } = requireForTenant(ctx, tenantId);
  return executor.update(
    { id: row.id, version: row.version, changes: { linkedResources: JSON.stringify(linked) } },
    user,
    db,
    { streamTenantId },
  );
}

async function normalizeUpload(
  bytes: Uint8Array,
  maxBytes: number,
): Promise<
  | { readonly failure: WriteResult<never> }
  | { readonly image: Awaited<ReturnType<typeof normalizeResourceImage>> }
> {
  if (bytes.length > maxBytes) {
    return {
      failure: writeFailure(
        new UnprocessableError(TemplateResolverErrors.resourceTooLarge, {
          i18nKey: "templateResolver.errors.resource.tooLarge",
          details: { maxBytes, size: bytes.length },
        }),
      ),
    };
  }
  try {
    return { image: await normalizeResourceImage(Buffer.from(bytes)) };
  } catch (cause) {
    return {
      failure: writeFailure(
        new UnprocessableError(TemplateResolverErrors.resourceUnsupportedImage, {
          i18nKey: "templateResolver.errors.resource.unsupportedImage",
          cause: cause instanceof Error ? cause : undefined,
        }),
      ),
    };
  }
}

type ImageTarget = {
  readonly row: TemplateResourceRow | undefined;
  readonly links: Readonly<Record<string, LinkedResourceEntry>>;
};

// Runs before the upload (reject early, store nothing) and again in the transaction on the fresh row.
async function checkImageTarget(args: {
  readonly ctx: PrepareContext;
  readonly tenantId: TenantId;
  readonly templateId?: string | undefined;
  readonly key?: string | undefined;
}): Promise<WriteResult<ImageTarget>> {
  const { ctx, tenantId, templateId, key } = args;
  let row: TemplateResourceRow | undefined;
  if (templateId !== undefined) {
    row = await fetchOne<TemplateResourceRow>(
      requireForTenant(ctx, tenantId).db,
      templateResourcesTable,
      { tenantId, id: templateId },
    );
    if (row === undefined) return writeFailure(new NotFoundError("template-resource", templateId));
  }
  const links = row === undefined ? {} : parseLinkedResourceEntries(row.linkedResources);
  if (key !== undefined && isAttachmentKey(links, key)) return attachmentInvalid("key_in_use");
  return { isSuccess: true, data: { row, links } };
}

// beforeTransaction half: normalizes the image and uploads it to the target tenant's storage.
// The caller is responsible for authorization; the function trusts tenantId.
export async function prepareTemplateResourceBeforeTransaction(
  args: TenantScope & {
    readonly bytes: Uint8Array;
    readonly maxBytes: number;
    readonly templateId?: string;
    readonly key?: string;
  },
): Promise<BeforeTransactionResult<PreparedTemplateImage>> {
  const { bytes, maxBytes, key } = args;
  const normalized = await normalizeUpload(bytes, maxBytes);
  if ("failure" in normalized) return normalized.failure;
  const { image } = normalized;

  const target = await checkImageTarget(args);
  if (!target.isSuccess) return target;

  const uploaded = await uploadToTenant(args, {
    // Neutral name: the source's file name may be personal data.
    fileName: `${key ?? "resource"}.${extensionForResourceContentType(image.contentType) ?? "bin"}`,
    mimeType: image.contentType,
    data: image.data,
  });
  if (!uploaded.isSuccess) return uploaded;
  return {
    isSuccess: true,
    data: {
      kind: "image",
      contentType: image.contentType,
      width: image.width,
      height: image.height,
      size: image.data.length,
      upload: uploaded.data,
    },
    ...(uploaded.release && { release: uploaded.release }),
  };
}

// The prepare phase runs before the transaction, so it must not rely on anything the in-transaction
// context adds (events, dispatch.write).
export type PrepareContext = HandlerContext | BeforeTransactionContext;

export type Release = () => Promise<void>;

// Tries every release, so one failing delete does not strand the other uploads; the first rejection is rethrown.
export async function releaseAll(releases: readonly Release[]): Promise<void> {
  const settled = await Promise.allSettled(releases.map((release) => release()));
  const rejected = settled.find((outcome) => outcome.status === "rejected");
  if (rejected?.status === "rejected") throw rejected.reason;
}

// Failure paths: a failing release must not replace the upload error the caller needs to see.
export async function releaseAfterFailure(
  ctx: PrepareContext,
  releases: readonly Release[],
): Promise<void> {
  try {
    await releaseAll(releases);
  } catch (releaseError) {
    ctx.obs.log?.warn("template upload rollback: releasing stored files failed", {
      error: releaseError instanceof Error ? releaseError.message : String(releaseError),
    });
  }
}

// Transaction half: creates the fileRef row for the prepared upload and, with templateId + key,
// links it into the target tenant's template.
export async function storePreparedTemplateResource(
  args: TenantScope<HandlerContext> & {
    readonly prepared: PreparedTemplateImage;
    readonly templateId?: string;
    readonly key?: string;
  },
): Promise<WriteResult<StoredTemplateResource>> {
  const { prepared, key } = args;
  const target = await checkImageTarget(args);
  if (!target.isSuccess) return target;
  const { row, links } = target.data;

  const created = await createFileRefFromPrepared(args, prepared.upload);
  if (!created.isSuccess) return created;

  if (row !== undefined && key !== undefined) {
    // The replaced FileRef stays: copy-locale and tenant overrides can share ids and
    // there is no reference count to tell when the last user is gone.
    const linked = await saveLinkedResources(args, row, { ...links, [key]: created.data.id });
    if (!linked.isSuccess) return linked;
  }

  return {
    isSuccess: true as const,
    data: {
      fileRefId: created.data.id,
      ...(key !== undefined && { key }),
      contentType: prepared.contentType,
      width: prepared.width,
      height: prepared.height,
      size: prepared.size,
    },
  };
}

// Creates the fileRef rows for a bundle's prepared uploads; the importer links the entries.
export async function createPreparedBundleResourceEntry(
  scope: TenantScope,
  prepared: PreparedTemplateFile,
): Promise<WriteResult<LinkedResourceEntry>> {
  const created = await createFileRefFromPrepared(scope, prepared.upload);
  if (!created.isSuccess) return created;
  return {
    isSuccess: true,
    data:
      prepared.kind === "image"
        ? created.data.id
        : { kind: "file", fileRefId: created.data.id, fileName: prepared.fileName },
  };
}
