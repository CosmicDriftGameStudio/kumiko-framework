import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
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
  sniffMimeType,
  type UploadedFileBytes,
  uploadFileBytesBeforeTransaction,
} from "@cosmicdrift/kumiko-framework/files";
import { fileContextForTenant, readFileRefContent } from "../file-foundation/index.ts";
import {
  extensionForResourceContentType,
  requireForTenant,
  unprocessable,
} from "../shared/index.ts";
import {
  DEFAULT_RESOURCE_MAX_BYTES,
  MAX_FILE_ATTACHMENTS_PER_TEMPLATE,
  RESOURCE_MAX_BYTES_CONFIG_KEY,
} from "./handlers/resource-shared.ts";
import { executor } from "./handlers/shared.ts";
import {
  attachmentEntriesOf,
  isFileAttachmentEntry,
  type LinkedResourceEntry,
  parseLinkedResourceEntries,
  templatePdfAttachmentLinkSchema,
} from "./linked-resources.ts";
import { normalizeResourceImage } from "./resource-image.ts";
import { type TemplateResourceRow, templateResourcesTable } from "./table.ts";
import { ACTIVE_TEMPLATE_STATUS, SYSTEM_TENANT_ID } from "./web/constants.ts";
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

const attachmentInvalid = (code: string): WriteResult<never> =>
  unprocessable(
    TemplateResolverErrors.attachmentInvalid,
    "templateResolver.errors.attachment.invalid",
    {
      code,
    },
  );

function isImageKey(links: Readonly<Record<string, LinkedResourceEntry>>, key: string) {
  return typeof links[key] === "string";
}

function isAttachmentKey(links: Readonly<Record<string, LinkedResourceEntry>>, key: string) {
  const occupant = links[key];
  return occupant !== undefined && typeof occupant !== "string";
}

type TenantScope<Context extends PrepareContext = PrepareContext> = {
  readonly ctx: Context;
  readonly user: SessionUser;
  readonly tenantId: TenantId;
};

// The upload goes to the target tenant's storage and the release checks that tenant's fileRef rows,
// so both receive the target tenant's db and identity.
function uploadToTenant(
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

function createFileRefFromPrepared(
  { ctx, user, tenantId }: TenantScope,
  upload: UploadedFileBytes,
) {
  return createFileRefFromUploadedBytes(
    { db: requireForTenant(ctx, tenantId).db, user: { ...user, tenantId } },
    upload,
  );
}

function saveLinkedResources(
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

// `upload` is absent for a rendered-PDF link, which carries no file.
export type PreparedLinkedResourceCopy = {
  readonly key: string;
  readonly entry: LinkedResourceEntry;
  readonly upload?: UploadedFileBytes;
};

// The source row's own fileName is personal data and may be ciphertext, so the copy is named from
// the link entry or the key.
function copiedFileName(key: string, entry: LinkedResourceEntry, contentType: string): string {
  if (typeof entry !== "string" && isFileAttachmentEntry(entry)) return entry.fileName;
  return `${key}.${extensionForResourceContentType(contentType) ?? "bin"}`;
}

function sourceUnreadable(): WriteResult<never> {
  return unprocessable(
    TemplateResolverErrors.resourceSourceUnreadable,
    "templateResolver.errors.resource.sourceUnreadable",
  );
}

// Undefined: the fileRef row exists but its bytes cannot be read, which must not look like a
// deleted file. The provider is chosen by the tenant of the fileRef, not by the caller's.
async function readCopySource(
  ctx: PrepareContext,
  fileRefId: string,
): Promise<{ contentType: string; bytes: Uint8Array } | null | undefined> {
  try {
    const found = await readFileRefContent({
      db: ctx.db,
      filesForTenant: (tid) => fileContextForTenant(ctx, ctx.user.tenantId, tid),
      fileRefId,
      allowedTenantIds: [SYSTEM_TENANT_ID, ctx.user.tenantId],
    });
    return found === null ? null : { contentType: found.contentType, bytes: found.content };
  } catch (cause) {
    ctx.obs.log?.warn("template copy: source file could not be read", {
      fileRefId,
      errorClass: cause instanceof Error ? cause.name : typeof cause,
    });
    return undefined;
  }
}

// beforeTransaction half: copies the file behind every entry into the target tenant's storage, so a
// template copied from the system default keeps working once the tenant exports it or measures its
// attachments. An entry whose source file is gone is left out: it could not be resolved at render
// time either. A failed or throwing upload releases the ones before it.
export async function prepareLinkedResourceCopiesBeforeTransaction(args: {
  readonly ctx: PrepareContext;
  readonly user: SessionUser;
  readonly tenantId: TenantId;
  readonly resources: Readonly<Record<string, LinkedResourceEntry>>;
}): Promise<BeforeTransactionResult<readonly PreparedLinkedResourceCopy[]>> {
  const { ctx, user, tenantId, resources } = args;
  const copies: PreparedLinkedResourceCopy[] = [];
  const releases: Release[] = [];
  try {
    for (const [key, entry] of Object.entries(resources)) {
      if (typeof entry !== "string" && entry.kind === "rendered-pdf") {
        copies.push({ key, entry });
        continue;
      }
      const source = await readCopySource(ctx, typeof entry === "string" ? entry : entry.fileRefId);
      if (source === undefined) {
        await releaseAfterFailure(ctx, releases);
        return sourceUnreadable();
      }
      // skip: the source fileRef is deleted or unknown, so there is nothing to copy
      if (source === null) continue;
      const uploaded = await uploadToTenant(
        { ctx, user, tenantId },
        {
          fileName: copiedFileName(key, entry, source.contentType),
          mimeType: source.contentType,
          data: source.bytes,
        },
      );
      if (!uploaded.isSuccess) {
        await releaseAfterFailure(ctx, releases);
        return uploaded;
      }
      if (uploaded.release) releases.push(uploaded.release);
      copies.push({ key, entry, upload: uploaded.data });
    }
  } catch (cause) {
    await releaseAfterFailure(ctx, releases);
    throw cause;
  }
  return { isSuccess: true, data: copies, release: () => releaseAll(releases) };
}

// Transaction half: creates the target tenant's fileRef rows and returns the entries pointing at them.
export async function createLinkedResourceCopies(
  scope: TenantScope,
  prepared: readonly PreparedLinkedResourceCopy[],
): Promise<WriteResult<Record<string, LinkedResourceEntry>>> {
  const linked: Record<string, LinkedResourceEntry> = {};
  for (const { key, entry, upload } of prepared) {
    if (typeof entry !== "string" && entry.kind === "rendered-pdf") {
      linked[key] = entry;
      continue;
    }
    // skip: a file entry without a copy must not carry the source tenant's fileRefId over
    if (upload === undefined) continue;
    const created = await createFileRefFromPrepared(scope, upload);
    if (!created.isSuccess) return created;
    linked[key] =
      typeof entry === "string" ? created.data.id : { ...entry, fileRefId: created.data.id };
  }
  return { isSuccess: true, data: linked };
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

const ATTACHMENT_TYPES = [
  { contentType: "application/pdf", extension: "pdf" },
  { contentType: "image/png", extension: "png" },
  { contentType: "image/jpeg", extension: "jpg" },
] as const;

function detectAttachmentType(bytes: Uint8Array) {
  const sniffed = sniffMimeType(bytes);
  return ATTACHMENT_TYPES.find(({ contentType }) => contentType === sniffed);
}

export type StoredTemplateAttachment = {
  readonly fileRefId: string;
  readonly key: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly size: number;
};

export function attachmentNeedsMailTemplate(): WriteResult<never> {
  return attachmentInvalid("mail_only");
}

export function attachmentLimitFailure(): WriteResult<never> {
  return unprocessable(
    TemplateResolverErrors.attachmentLimit,
    "templateResolver.errors.attachment.limit",
    { max: MAX_FILE_ATTACHMENTS_PER_TEMPLATE },
    { max: MAX_FILE_ATTACHMENTS_PER_TEMPLATE },
  );
}

// Files and rendered PDFs share one cap; the entry being replaced under `key` does not count.
export function otherAttachmentCount(
  linked: Readonly<Record<string, LinkedResourceEntry>>,
  key: string,
): number {
  return attachmentEntriesOf(linked).filter(([linkedKey]) => linkedKey !== key).length;
}

function inspectAttachmentBytes(
  bytes: Uint8Array,
  maxBytes: number,
):
  | { readonly failure: WriteResult<never> }
  | { readonly type: NonNullable<ReturnType<typeof detectAttachmentType>> } {
  if (bytes.length > maxBytes) {
    return {
      failure: writeFailure(
        new UnprocessableError(TemplateResolverErrors.resourceTooLarge, {
          details: { maxBytes, size: bytes.length },
        }),
      ),
    };
  }
  const type = detectAttachmentType(bytes);
  if (type === undefined) {
    return {
      failure: unprocessable(
        TemplateResolverErrors.attachmentUnsupportedType,
        "templateResolver.errors.attachment.unsupportedType",
      ),
    };
  }
  return { type };
}

type AttachmentTarget = {
  readonly row: TemplateResourceRow;
  readonly linked: Readonly<Record<string, LinkedResourceEntry>>;
};

// Runs before the upload (reject early, store nothing) and again in the transaction on the fresh row.
async function checkAttachmentTarget(args: {
  readonly ctx: PrepareContext;
  readonly tenantId: TenantId;
  readonly templateId: string;
  readonly key: string;
}): Promise<WriteResult<AttachmentTarget>> {
  const { ctx, tenantId, templateId, key } = args;
  const row = await fetchOne<TemplateResourceRow>(
    requireForTenant(ctx, tenantId).db,
    templateResourcesTable,
    { tenantId, id: templateId },
  );
  if (row === undefined) return writeFailure(new NotFoundError("template-resource", templateId));
  if (row.kind !== "mail") return attachmentNeedsMailTemplate();

  const linked = parseLinkedResourceEntries(row.linkedResources);
  if (otherAttachmentCount(linked, key) >= MAX_FILE_ATTACHMENTS_PER_TEMPLATE) {
    return attachmentLimitFailure();
  }
  if (isImageKey(linked, key)) return attachmentInvalid("key_in_use");
  return { isSuccess: true, data: { row, linked } };
}

// beforeTransaction half: validates a PDF/PNG/JPEG and uploads it unchanged to the target tenant's
// storage. With templateId the template is checked first; a bundle import has none yet.
export async function prepareTemplateAttachmentBeforeTransaction(
  args: TenantScope & {
    readonly bytes: Uint8Array;
    readonly maxBytes: number;
    readonly key: string;
    readonly fileName: string;
    readonly templateId?: string;
  },
): Promise<BeforeTransactionResult<PreparedTemplateAttachment>> {
  const { ctx, tenantId, bytes, maxBytes, key, fileName, templateId } = args;
  const inspected = inspectAttachmentBytes(bytes, maxBytes);
  if ("failure" in inspected) return inspected.failure;
  const { type } = inspected;

  if (templateId !== undefined) {
    const target = await checkAttachmentTarget({ ctx, tenantId, templateId, key });
    if (!target.isSuccess) return target;
  }

  const uploaded = await uploadToTenant(args, {
    // Neutral stored name: the admin's file name may be personal data and lives in the link entry.
    fileName: `${key}.${type.extension}`,
    mimeType: type.contentType,
    data: bytes,
  });
  if (!uploaded.isSuccess) return uploaded;
  return {
    isSuccess: true,
    data: {
      kind: "attachment",
      contentType: type.contentType,
      size: bytes.length,
      fileName,
      upload: uploaded.data,
    },
    ...(uploaded.release && { release: uploaded.release }),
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

// Transaction half: creates the fileRef row for the prepared upload and links it under `key` in a
// mail template of the target tenant.
export async function storePreparedTemplateAttachment(
  args: TenantScope<HandlerContext> & {
    readonly prepared: PreparedTemplateAttachment;
    readonly templateId: string;
    readonly key: string;
  },
): Promise<WriteResult<StoredTemplateAttachment>> {
  const { prepared, key } = args;
  const target = await checkAttachmentTarget(args);
  if (!target.isSuccess) return target;
  const { row, linked } = target.data;

  const created = await createFileRefFromPrepared(args, prepared.upload);
  if (!created.isSuccess) return created;

  const entry: LinkedResourceEntry = {
    kind: "file",
    fileRefId: created.data.id,
    fileName: prepared.fileName,
  };
  const updated = await saveLinkedResources(args, row, { ...linked, [key]: entry });
  if (!updated.isSuccess) return updated;

  return {
    isSuccess: true as const,
    data: {
      fileRefId: created.data.id,
      key,
      fileName: prepared.fileName,
      contentType: prepared.contentType,
      size: prepared.size,
    },
  };
}

export type LinkedTemplatePdfAttachment = {
  readonly key: string;
  readonly templateSlug: string;
  readonly fileName: string;
};

// Links a PDF that is rendered from a document template at send time into a mail template of the
// target tenant. Nothing is stored besides the link entry. The caller authorizes tenantId.
export async function linkTemplatePdfAttachment(
  args: TenantScope<HandlerContext> & {
    readonly templateId: string;
    readonly key: string;
    readonly templateSlug: string;
    readonly fileName: string;
  },
): Promise<WriteResult<LinkedTemplatePdfAttachment>> {
  const { ctx, tenantId, templateId, key } = args;
  const link = templatePdfAttachmentLinkSchema.safeParse({
    kind: "rendered-pdf",
    templateSlug: args.templateSlug,
    fileName: args.fileName,
  });
  if (!link.success) return attachmentInvalid("invalid_pdf_link");

  const { db } = requireForTenant(ctx, tenantId);
  const row = await fetchOne<TemplateResourceRow>(db, templateResourcesTable, {
    tenantId,
    id: templateId,
  });
  if (row === undefined) return writeFailure(new NotFoundError("template-resource", templateId));
  if (row.kind !== "mail") return attachmentNeedsMailTemplate();

  const linked = parseLinkedResourceEntries(row.linkedResources);
  if (isImageKey(linked, key)) return attachmentInvalid("key_in_use");
  if (otherAttachmentCount(linked, key) >= MAX_FILE_ATTACHMENTS_PER_TEMPLATE) {
    return attachmentLimitFailure();
  }

  const visibleTemplates = await selectMany<TemplateResourceRow>(
    db,
    templateResourcesTable,
    {
      tenantId: [tenantId, SYSTEM_TENANT_ID],
      slug: link.data.templateSlug,
      kind: "document-pdf",
      status: ACTIVE_TEMPLATE_STATUS,
    },
    { limit: 1 },
  );
  if (visibleTemplates.length === 0) {
    return unprocessable(
      TemplateResolverErrors.attachmentPdfTemplateMissing,
      "templateResolver.errors.attachment.pdfTemplateMissing",
      { templateSlug: link.data.templateSlug },
      { slug: link.data.templateSlug },
    );
  }

  const updated = await saveLinkedResources(args, row, { ...linked, [key]: link.data });
  if (!updated.isSuccess) return updated;

  return {
    isSuccess: true as const,
    data: { key, templateSlug: link.data.templateSlug, fileName: link.data.fileName },
  };
}
