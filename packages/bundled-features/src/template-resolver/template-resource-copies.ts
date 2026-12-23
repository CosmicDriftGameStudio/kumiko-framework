import type {
  BeforeTransactionResult,
  SessionUser,
  TenantId,
  WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import type { UploadedFileBytes } from "@cosmicdrift/kumiko-framework/files";
import { fileContextForTenant, readFileRefContent } from "../file-foundation/index.ts";
import { extensionForResourceContentType, unprocessable } from "../shared/index.ts";
import {
  isFileAttachmentEntry,
  isPdfAttachmentLink,
  type LinkedResourceEntry,
} from "./linked-resources.ts";
import {
  createFileRefFromPrepared,
  type PrepareContext,
  type Release,
  releaseAfterFailure,
  releaseAll,
  type TenantScope,
  uploadToTenant,
} from "./store-template-resource.ts";
import { SYSTEM_TENANT_ID } from "./web/constants.ts";
import { TemplateResolverErrors } from "./web/qualified-names.ts";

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

// Data is null when the source fileRef is deleted or unknown: there is nothing to copy.
async function prepareResourceCopy(
  scope: TenantScope,
  key: string,
  entry: LinkedResourceEntry,
): Promise<BeforeTransactionResult<PreparedLinkedResourceCopy | null>> {
  if (isPdfAttachmentLink(entry)) return { isSuccess: true, data: { key, entry } };
  const fileRefId = typeof entry === "string" ? entry : entry.fileRefId;
  const source = await readCopySource(scope.ctx, fileRefId);
  if (source === undefined) return sourceUnreadable();
  if (source === null) return { isSuccess: true, data: null };
  const uploaded = await uploadToTenant(scope, {
    fileName: copiedFileName(key, entry, source.contentType),
    mimeType: source.contentType,
    data: source.bytes,
  });
  if (!uploaded.isSuccess) return uploaded;
  return {
    isSuccess: true,
    data: { key, entry, upload: uploaded.data },
    ...(uploaded.release && { release: uploaded.release }),
  };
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
  const { ctx, resources } = args;
  const copies: PreparedLinkedResourceCopy[] = [];
  const releases: Release[] = [];
  try {
    for (const [key, entry] of Object.entries(resources)) {
      const prepared = await prepareResourceCopy(args, key, entry);
      if (!prepared.isSuccess) {
        await releaseAfterFailure(ctx, releases);
        return prepared;
      }
      if (prepared.release) releases.push(prepared.release);
      if (prepared.data !== null) copies.push(prepared.data);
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
    if (isPdfAttachmentLink(entry)) {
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
