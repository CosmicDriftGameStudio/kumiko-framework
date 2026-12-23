import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type {
  BeforeTransactionResult,
  HandlerContext,
  TenantId,
  WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  NotFoundError,
  UnprocessableError,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { sniffMimeType } from "@cosmicdrift/kumiko-framework/files";
import { requireForTenant, unprocessable } from "../shared/index.ts";
import { MAX_FILE_ATTACHMENTS_PER_TEMPLATE } from "./handlers/resource-shared.ts";
import {
  attachmentEntriesOf,
  type LinkedResourceEntry,
  parseLinkedResourceEntries,
  templatePdfAttachmentLinkSchema,
} from "./linked-resources.ts";
import {
  attachmentInvalid,
  createFileRefFromPrepared,
  type PrepareContext,
  type PreparedTemplateAttachment,
  saveLinkedResources,
  type TenantScope,
  uploadToTenant,
} from "./store-template-resource.ts";
import { type TemplateResourceRow, templateResourcesTable } from "./table.ts";
import { ACTIVE_TEMPLATE_STATUS, SYSTEM_TENANT_ID } from "./web/constants.ts";
import { TemplateResolverErrors } from "./web/qualified-names.ts";

function isImageKey(links: Readonly<Record<string, LinkedResourceEntry>>, key: string) {
  return typeof links[key] === "string";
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

// Attachments only exist on mail templates.
async function loadMailTemplateRow(
  db: Parameters<typeof fetchOne>[0],
  tenantId: TenantId,
  templateId: string,
): Promise<WriteResult<TemplateResourceRow>> {
  const row = await fetchOne<TemplateResourceRow>(db, templateResourcesTable, {
    tenantId,
    id: templateId,
  });
  if (row === undefined) return writeFailure(new NotFoundError("template-resource", templateId));
  if (row.kind !== "mail") return attachmentNeedsMailTemplate();
  return { isSuccess: true, data: row };
}

// Runs before the upload (reject early, store nothing) and again in the transaction on the fresh row.
async function checkAttachmentTarget(args: {
  readonly ctx: PrepareContext;
  readonly tenantId: TenantId;
  readonly templateId: string;
  readonly key: string;
}): Promise<WriteResult<AttachmentTarget>> {
  const { ctx, tenantId, templateId, key } = args;
  const { db } = requireForTenant(ctx, tenantId);
  const found = await loadMailTemplateRow(db, tenantId, templateId);
  if (!found.isSuccess) return found;
  const row = found.data;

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

async function hasDocumentTemplate(
  db: Parameters<typeof selectMany>[0],
  tenantId: TenantId,
  slug: string,
): Promise<boolean> {
  const visible = await selectMany<TemplateResourceRow>(
    db,
    templateResourcesTable,
    {
      tenantId: [tenantId, SYSTEM_TENANT_ID],
      slug,
      kind: "document-pdf",
      status: ACTIVE_TEMPLATE_STATUS,
    },
    { limit: 1 },
  );
  return visible.length > 0;
}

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
  const found = await loadMailTemplateRow(db, tenantId, templateId);
  if (!found.isSuccess) return found;
  const row = found.data;

  const linked = parseLinkedResourceEntries(row.linkedResources);
  if (isImageKey(linked, key)) return attachmentInvalid("key_in_use");
  if (otherAttachmentCount(linked, key) >= MAX_FILE_ATTACHMENTS_PER_TEMPLATE) {
    return attachmentLimitFailure();
  }

  if (!(await hasDocumentTemplate(db, tenantId, link.data.templateSlug))) {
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
