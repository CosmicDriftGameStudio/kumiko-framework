// Server-only module for the `ai-agent-attachment` entity: its definition,
// table lookup, magic-byte/UTF-8 content verification, and the replay-time
// resolver that turns a turn's `AttachmentRef[]` into provider `ContentBlock`s.
// A standalone module (not part of attachments-feature.ts or feature.ts) so
// BOTH the opt-in attachments feature (attach write handler) and ai-agent's
// core feature.ts (turn replay, attachment-policy query) can import it
// without either depending on the other's feature module — same
// import-cycle avoidance as conversation-ownership.ts for the turn table.

import type { ContentBlock, ContentInputMimeType } from "@cosmicdrift/kumiko-ai-foundation";
import {
  DOCUMENT_EXTRACT_AGGREGATE_TYPE,
  documentExtractEntity,
  documentExtractsTable,
  EXT_DOCUMENT_INGEST_PROVIDER,
  listIngestibleMimeTypes,
  type ResolvedDocumentIngestProvider,
  readIngestPages,
  resolveDocumentIngestProviders,
} from "@cosmicdrift/kumiko-bundled-features/document-ingest-foundation";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
  runInOwnTransaction,
  type SchemaTable,
  selectMany,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createFileField,
  createNumberField,
  createTextField,
  type Registry,
  type SessionUser,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable, reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import {
  buildStorageKey,
  type FileContext,
  fileRefEntity,
  fileRefsTable,
  normalizeMimeType,
  sniffMimeType,
  validateFile,
} from "@cosmicdrift/kumiko-framework/files";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { listToolReadableMimeTypes } from "./attachment-tool-readable.ts";
import {
  AI_AGENT_ATTACHMENT_EXTENSIONS,
  AI_AGENT_ATTACHMENT_FIELD_MAX_SIZE,
  ATTACHMENT_ENTITY_NAME,
  ATTACHMENT_FILE_FIELD,
  type AttachmentMimeType,
  type AttachmentRef,
  type AttachmentStatusState,
  attachmentLabelMarker,
  INGEST_FAILURE_REASON,
  isAttachmentMimeTypeSupported,
  MAX_ATTACHMENT_FILE_NAME_CHARS,
  MAX_INGESTED_TEXT_CHARS,
  MAX_INGESTED_TEXT_CHARS_PER_CONVERSATION,
  resolveAttachmentDelivery,
} from "./attachments.ts";
import { AGENT_REASONS } from "./types.ts";

// Read-only access to document-ingest-foundation's `documentExtract` entity —
// the foundation doesn't export its own executor, so ai-agent builds its own
// (same convention the foundation itself uses internally, see executor.ts).
// Never used to write: only .detail() (decrypts `pages`) and raw selects on
// non-PII columns (id, fileRefId, meta) for "is there a ready extract yet".
const documentExtractExecutor = createEventStoreExecutor(
  documentExtractsTable,
  documentExtractEntity,
  {
    entityName: DOCUMENT_EXTRACT_AGGREGATE_TYPE,
  },
);

export const aiAgentAttachmentEntity = createEntity({
  name: "ai-agent-attachment",
  table: "ai_agent_attachments",
  fields: {
    /** Groups attachments into the conversation they were uploaded for —
     *  mirrors ai-agent-turn.conversationId. */
    conversationId: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    /** Stores the uploaded fileRef's id (UUID), same convention as any
     *  other `createFileField` column — the actual bytes live in
     *  `file_refs`/the storage provider, never here.
     *
     *  `personal: { of: "authorId" }`, same as the sibling `fileName` field:
     *  `fileRefDeleteHook` (kumiko-bundled-features) treats the linked
     *  fileRef as the author's personal data — Art. 17 forget hard-deletes
     *  the binary and the `file_refs` row, not just severs `insertedById`.
     *  The framework does not encrypt file fields, so the column holds the
     *  plain fileRef id; forget removes the row and the fileRef instead. */
    [ATTACHMENT_FILE_FIELD]: createFileField({
      accept: AI_AGENT_ATTACHMENT_EXTENSIONS,
      maxSize: AI_AGENT_ATTACHMENT_FIELD_MAX_SIZE,
      required: true,
      personal: { of: "authorId", whenAbsent: "tenant" },
    }),
    /** Copy of the fileRef's decrypted original filename, captured once at
     *  attach time — used for the composer's chip label and the replay-time
     *  ContentBlock `title`/placeholder text without re-touching fileRef. */
    fileName: createTextField({
      required: true,
      personal: { of: "authorId", whenAbsent: "tenant" },
      find: "none",
    }),
    /** Canonical MIME type derived from the storage-key extension at attach
     *  time (never the client-declared one) — see attachments-feature.ts. */
    mimeType: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    size: createNumberField({
      required: true,
      integer: true,
      personal: false,
      reason: "technical_reference",
    }),
    /** Session user who attached the file — GDPR subject + ownership check,
     *  same convention as ai-agent-turn.authorId. */
    authorId: createTextField({ required: false, personal: "ref" }),
  },
});

export const aiAgentAttachmentTableFromRegistry = (registry: Registry): SchemaTable =>
  entityTableFromRegistry(registry, ATTACHMENT_ENTITY_NAME, aiAgentAttachmentEntity);

export type AiAgentAttachmentRow = {
  readonly id: string;
  readonly conversationId: string;
  readonly file: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly size: number;
  readonly authorId: string | null;
};

/** Shape safe for a raw `selectMany` against this table — `file` and
 *  `fileName` are KMS PII-subject fields (`personal: { of: "authorId" }`)
 *  and may be ciphertext or the erased sentinel at rest, so this type
 *  deliberately omits both. Only `.detail()` (see `loadAttachmentDetail`)
 *  may read them. */
export type AiAgentAttachmentSummaryRow = {
  readonly id: string;
  readonly conversationId: string;
  readonly mimeType: string;
  readonly size: number;
  readonly authorId: string | null;
};

export async function loadAttachmentsForConversation(
  db: TenantDb,
  registry: Registry,
  conversationId: string,
): Promise<readonly AiAgentAttachmentSummaryRow[]> {
  const table = aiAgentAttachmentTableFromRegistry(registry);
  return selectMany<AiAgentAttachmentSummaryRow>(db, table, { conversationId });
}

/** Raw select for `ai-agent:query:attachment-status` — id/mimeType/authorId
 *  are never PII (see `AiAgentAttachmentSummaryRow`), so this never needs
 *  `.detail()`. A caller must still filter the result by `authorId` before
 *  returning anything to the client (see feature.ts): this alone does not
 *  enforce ownership, it just scopes the query to the requested ids. */
export async function loadAttachmentSummariesByIds(
  db: TenantDb,
  registry: Registry,
  attachmentIds: readonly string[],
): Promise<readonly AiAgentAttachmentSummaryRow[]> {
  if (attachmentIds.length === 0) return [];
  const table = aiAgentAttachmentTableFromRegistry(registry);
  return selectMany<AiAgentAttachmentSummaryRow>(db, table, { id: attachmentIds });
}

/** Decrypted `fileName` for one already-attached row, via `.detail()` — the
 *  only path that may read `fileName` out of this table (a raw `selectMany`
 *  sees PII-ciphertext under a configured KMS). Used once, when a `stream:
 *  turn` call references `attachmentIds` and needs to bake the plaintext
 *  name into the new turn's persisted `AttachmentRef[]`. */
export async function loadAttachmentDetail(
  db: TenantDb,
  registry: Registry,
  user: SessionUser,
  attachmentId: string,
): Promise<AiAgentAttachmentRow | null> {
  const table = aiAgentAttachmentTableFromRegistry(registry);
  const exec = createEventStoreExecutor(table, aiAgentAttachmentEntity, {
    entityName: ATTACHMENT_ENTITY_NAME,
  });
  const row = await exec.detail({ id: attachmentId }, user, db);
  return row as AiAgentAttachmentRow | null; // @cast-boundary engine-payload
}

// =============================================================================
// Content verification — re-checked at attach time (not just at upload) since
// the upload route never UTF-8-checks text/plain or text/csv bytes, and a
// fileRef uploaded before kumiko 0.315 was never content-checked at all.
// =============================================================================

function isValidUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** Delegates the binary formats to the framework's own `sniffMimeType`: OLE2
 *  always sniffs as `application/msword`, any ZIP as the docx MIME (xls/xlsx
 *  aren't distinguishable by bytes alone) — the office provider's own job
 *  does the deeper structure check. */
export function attachmentBytesMatchMimeType(
  mimeType: AttachmentMimeType,
  bytes: Uint8Array,
): boolean {
  switch (mimeType) {
    case "text/plain":
    case "text/csv":
      return isValidUtf8(bytes);
    default:
      return sniffMimeType(bytes) === mimeType;
  }
}

// =============================================================================
// Replay resolution — turns an AttachmentRef (from a decrypted turn payload)
// into the ContentBlock the provider actually sees.
// =============================================================================

// The name is client-supplied and lands inside bracketed, quoted markers: a line break, quote or
// bracket in it could close the marker early and smuggle text into the prompt as if it were ours.
export function sanitizeAttachmentFileName(fileName: string): string {
  const flat = fileName
    .replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/"/g, "'")
    .replace(/\[/g, "(")
    .replace(/\]/g, ")")
    .replace(/\s+/g, " ")
    .trim();
  return flat.slice(0, MAX_ATTACHMENT_FILE_NAME_CHARS).toWellFormed();
}

function placeholderBlock(fileName: string): ContentBlock {
  return {
    type: "text",
    text: `[Attachment "${sanitizeAttachmentFileName(fileName)}" is no longer available]`,
  };
}

function toolOnlyBlock(fileName: string): ContentBlock {
  return {
    type: "text",
    text: `[Attachment "${sanitizeAttachmentFileName(fileName)}" can only be read with a tool]`,
  };
}

function contentBlockForBytes(
  mimeType: ContentInputMimeType,
  title: string,
  bytes: Uint8Array,
): ContentBlock {
  if (mimeType === "application/pdf") {
    return {
      type: "document",
      mimeType,
      data: Buffer.from(bytes).toString("base64"),
      title: sanitizeAttachmentFileName(title),
    };
  }
  if (mimeType === "text/plain" || mimeType === "text/csv") {
    return {
      type: "document",
      mimeType,
      text: new TextDecoder("utf-8").decode(bytes),
      title: sanitizeAttachmentFileName(title),
    };
  }
  return { type: "image", mimeType, data: Buffer.from(bytes).toString("base64") };
}

/** `file` holds the plain fileRef id (file fields are not encrypted). Forget
 *  hard-deletes the fileRef and the attachment row, so a missing row or a
 *  missing/soft-deleted fileRef is the "gone" case and yields undefined.
 *  The `PII_ERASED_SENTINEL` guard only covers legacy rows written while the
 *  column was still encrypted; the sentinel is no uuid and would make the
 *  fileRef lookup throw. Shared by the native storage-key lookup AND the
 *  ingest path's fileRef-liveness check. */
async function loadLiveAttachment(
  db: TenantDb,
  registry: Registry,
  user: SessionUser,
  attachmentId: string,
): Promise<
  | {
      readonly detail: AiAgentAttachmentRow;
      readonly fileRefId: string;
      readonly storageKey: string;
    }
  | undefined
> {
  const detail = await loadAttachmentDetail(db, registry, user, attachmentId);
  if (!detail || detail.file === PII_ERASED_SENTINEL) return undefined;
  // isDeleted:false mirrors kumiko-framework/files' loadFileForTenant — a
  // soft-deleted (trashed) fileRef must degrade here too.
  const [fileRef] = await selectMany<{ readonly id: string; readonly storageKey: string }>(
    db,
    fileRefsTable,
    { id: detail.file, isDeleted: false },
  );
  return fileRef ? { detail, fileRefId: fileRef.id, storageKey: fileRef.storageKey } : undefined;
}

async function resolveLiveFileRefId(
  db: TenantDb,
  registry: Registry,
  user: SessionUser,
  attachmentId: string,
): Promise<string | undefined> {
  return (await loadLiveAttachment(db, registry, user, attachmentId))?.fileRefId;
}

async function resolveStorageKey(
  db: TenantDb,
  registry: Registry,
  user: SessionUser,
  attachmentId: string,
): Promise<string | undefined> {
  return (await loadLiveAttachment(db, registry, user, attachmentId))?.storageKey;
}

type DocumentExtractSummary = {
  readonly id: string;
  readonly meta: unknown;
};

function hasIngestError(meta: unknown): meta is { readonly error: string } {
  return (
    typeof meta === "object" &&
    meta !== null &&
    typeof (meta as { readonly error?: unknown }).error === "string"
  );
}

/** Raw select on non-PII columns only (id, meta) — `pages` is `personal:
 *  "tenant"` and must go through `.detail()` (see `readExtractPages`).
 *  Newest-first: a provider could in theory be re-run for the same fileRef
 *  (no such path exists today, but nothing prevents it), so "latest wins"
 *  is the same convention as any other derived-data cache. */
async function findLatestExtract(
  db: TenantDb,
  fileRefId: string,
): Promise<DocumentExtractSummary | undefined> {
  const [extract] = await selectMany<DocumentExtractSummary>(
    db,
    documentExtractsTable,
    { fileRefId },
    { orderBy: { col: "insertedAt", direction: "desc" }, limit: 1 },
  );
  return extract;
}

async function readExtractPages(
  db: TenantDb,
  user: SessionUser,
  extractId: string,
): Promise<readonly { readonly text: string }[]> {
  const detail = await documentExtractExecutor.detail({ id: extractId }, user, db);
  return readIngestPages(detail?.["pages"]);
}

function truncatedIngestedText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars).toWellFormed()}\n[… truncated]`;
}

/** Explicit begin/end markers instead of a bare `[Attachment "<name>"]`
 *  header: the extracted text is untrusted user-supplied content (prompt-
 *  injection surface, same class as a tool result), so its boundary in the
 *  message must be unambiguous even after truncation — an unterminated block
 *  would let injected text blend into whatever comes after it with nothing
 *  to mark where the attachment's own content ends. `prompt.ts`'s ATTACHMENTS
 *  paragraph tells the model how to treat everything between the markers.
 *
 *  Marker lookalikes inside the text are defused instead of using a random
 *  nonce: the block is re-rendered on every turn, and a per-render nonce would
 *  change the history prefix and defeat provider prompt caching. */
function neutralizeMarkerLookalikes(text: string): string {
  return text.replace(/\[Attachment\b/gi, "[ Attachment");
}

export function ingestedTextBlock(
  fileName: string,
  text: string,
  maxChars: number = MAX_INGESTED_TEXT_CHARS,
): string {
  const safeName = sanitizeAttachmentFileName(fileName);
  const begin = `[Attachment "${safeName}" — extracted text begins]`;
  const end = `[Attachment "${safeName}" — extracted text ends]`;
  return `${begin}\n${neutralizeMarkerLookalikes(truncatedIngestedText(text, maxChars))}\n${end}`;
}

/** Ingest readiness for one attachment — shared by `stream:turn`'s synchronous
 *  new-send reject (feature.ts' `resolveNewAttachments`) AND the
 *  `attachment-status` poll query: both need the exact same "is there a
 *  ready extract yet" answer, just for different purposes (reject vs. report).
 *  `"reading"` covers both "job not run yet" and "job running" — the caller
 *  can't distinguish those without inspecting job internals, and doesn't
 *  need to: both mean "poll again". A missing/deleted fileRef reports
 *  `"failed"` (never `"reading"` forever) so the composer doesn't spin on an
 *  attachment that can never become ready. */
export async function resolveIngestReadiness(
  db: TenantDb,
  registry: Registry,
  user: SessionUser,
  attachmentId: string,
): Promise<{ readonly state: AttachmentStatusState; readonly error?: string }> {
  const fileRefId = await resolveLiveFileRefId(db, registry, user, attachmentId);
  if (!fileRefId) return { state: "failed", error: INGEST_FAILURE_REASON };
  const extract = await findLatestExtract(db, fileRefId);
  if (!extract) return { state: "reading" };
  // `extract.meta.error` is the provider's own raw failure message (can
  // carry hostnames/paths, see INGEST_FAILURE_REASON's own comment) — never
  // forwarded past this point, only its presence is.
  if (hasIngestError(extract.meta)) return { state: "failed", error: INGEST_FAILURE_REASON };
  return { state: "ready" };
}

/** Ingest delivery's replay block: `documentExtract` not found yet, or found
 *  but carrying `meta.error`, both degrade to the placeholder — same as the
 *  native path's missing/deleted fileRef. This is only reached for HISTORY
 *  replay of an already-sent turn (`resolveAttachmentContentBlocks`); the
 *  synchronous "not ready yet" reject for a brand-new send lives in
 *  feature.ts' `resolveNewAttachments` (`attachmentNotReady`/
 *  `attachmentIngestFailed`), which never reaches this function. */
async function loadIngestedText(
  ctx: AttachmentResolveCtx,
  attachment: AttachmentRef,
): Promise<LoadedAttachmentContent> {
  const placeholder: LoadedAttachmentContent = {
    kind: "block",
    block: placeholderBlock(attachment.fileName),
  };
  const fileRefId = await resolveLiveFileRefId(ctx.db, ctx.registry, ctx.user, attachment.id);
  if (!fileRefId) return placeholder;
  const extract = await findLatestExtract(ctx.db, fileRefId);
  if (!extract || hasIngestError(extract.meta)) return placeholder;
  const pages = await readExtractPages(ctx.db, ctx.user, extract.id);
  return {
    kind: "ingestedText",
    fileName: attachment.fileName,
    text: pages.map((page) => page.text).join("\n\n"),
  };
}

/** Resolves the document-ingest provider that would take `mimeType`, mirroring
 *  document-ingest-foundation's own dispatch (executor.ts) — used at attach
 *  time to enforce THAT provider's `maxFileBytes` (distinct from and usually
 *  smaller than `AttachmentTypeSpec.maxBytes`, the agent's own static per-type
 *  cap) before a request is ever allowed to reach the ingest job. `undefined`
 *  when no mounted provider registers `mimeType` at all. */
export function resolveIngestProviderForMimeType(
  registry: Registry,
  mimeType: string,
): ResolvedDocumentIngestProvider | undefined {
  const usages = registry.getExtensionUsages(EXT_DOCUMENT_INGEST_PROVIDER);
  return resolveDocumentIngestProviders(usages).get(normalizeMimeType(mimeType));
}

/** Mutable on purpose: one budget is shared by every attachment of a replay round. */
export type IngestedTextBudget = { remainingChars: number };

export function newIngestedTextBudget(): IngestedTextBudget {
  return { remainingChars: MAX_INGESTED_TEXT_CHARS_PER_CONVERSATION };
}

/** How many characters one attachment's text may show; deducts what it actually uses. */
export function takeIngestedTextChars(
  budget: IngestedTextBudget | undefined,
  textLength: number,
): number {
  if (!budget) return MAX_INGESTED_TEXT_CHARS;
  const allowed = Math.min(MAX_INGESTED_TEXT_CHARS, budget.remainingChars);
  budget.remainingChars -= Math.min(textLength, allowed);
  return allowed;
}

export type LoadedAttachmentContent =
  | { readonly kind: "block"; readonly block: ContentBlock }
  | { readonly kind: "ingestedText"; readonly fileName: string; readonly text: string };

type AttachmentDeliveryMimeTypes = {
  readonly ingestibleMimeTypes: ReadonlySet<string>;
  readonly toolReadableMimeTypes: ReadonlySet<string>;
};

export type AttachmentResolveCtx = {
  readonly db: TenantDb;
  readonly registry: Registry;
  /** Only read by the NATIVE path (`resolveStorageKey` + the actual byte
   *  read) — ingest delivery never touches storage, it reads the already-
   *  extracted text, so an ingest attachment resolves fine even when no
   *  file storage provider is configured. */
  readonly files?: FileContext;
  /** Resolving `file` goes through `.detail()` (see `resolveStorageKey`),
   *  which needs a session user for its ownership check — the same user for
   *  every attachment resolved through one ctx, since a conversation's
   *  attachments all share one author (enforced at attach time). */
  readonly user: SessionUser;
  /** The turn-replaying provider's supported input types — an attachment of
   *  a type the CURRENT provider can't take (e.g. history built under
   *  Anthropic replayed against openai-compat, which throws on documents)
   *  degrades to the placeholder instead of bricking the whole turn. */
  readonly providerInputMimeTypes: readonly ContentInputMimeType[];
  /** Caps the extracted text of all ingest attachments resolved through this ctx together; the
   *  per-attachment cap alone lets many small files blow up every replayed turn. */
  readonly ingestedTextBudget?: IngestedTextBudget;
};

/** Resolves one ContentBlock per attachment, in order. Only a missing entity
 *  row, a missing/deleted fileRef, or an unsupported-by-the-current-provider
 *  type degrade to an explicit placeholder text block — so an old turn can
 *  still replay after its uploader deleted the file via `DELETE /api/files`,
 *  or after a provider switch. A storage-read failure (DB down, bucket
 *  unreachable) throws: that's an infrastructure outage, not a legitimately
 *  missing attachment, and must surface as a turn failure, not a silently
 *  degraded answer. */
export async function resolveAttachmentContentBlocks(
  ctx: AttachmentResolveCtx,
  attachments: readonly AttachmentRef[],
  firstLabelPosition = 1,
): Promise<readonly ContentBlock[]> {
  return labelledAttachmentContentBlocks(
    await loadAttachmentContents(ctx, attachments),
    ctx.ingestedTextBudget,
    firstLabelPosition,
  );
}

export async function loadAttachmentContents(
  ctx: AttachmentResolveCtx,
  attachments: readonly AttachmentRef[],
): Promise<readonly LoadedAttachmentContent[]> {
  const deliveryMimeTypes: AttachmentDeliveryMimeTypes = {
    ingestibleMimeTypes: new Set(listIngestibleMimeTypes(ctx.registry)),
    toolReadableMimeTypes: new Set(listToolReadableMimeTypes(ctx.registry)),
  };
  return Promise.all(
    attachments.map((attachment) => loadAttachmentContent(ctx, attachment, deliveryMimeTypes)),
  );
}

// The shared text budget is spent here in label order, never in read-completion order, so the replayed prefix stays stable.
export function labelledAttachmentContentBlocks(
  contents: readonly LoadedAttachmentContent[],
  ingestedTextBudget: IngestedTextBudget | undefined,
  firstLabelPosition = 1,
): readonly ContentBlock[] {
  const blocks: ContentBlock[] = [];
  for (const [index, content] of contents.entries()) {
    blocks.push({ type: "text", text: attachmentLabelMarker(firstLabelPosition + index) });
    blocks.push(
      content.kind === "block"
        ? content.block
        : {
            type: "text",
            text: ingestedTextBlock(
              content.fileName,
              content.text,
              takeIngestedTextChars(ingestedTextBudget, content.text.length),
            ),
          },
    );
  }
  return blocks;
}

async function loadAttachmentContent(
  ctx: AttachmentResolveCtx,
  attachment: AttachmentRef,
  deliveryMimeTypes: AttachmentDeliveryMimeTypes,
): Promise<LoadedAttachmentContent> {
  const delivery = resolveAttachmentDelivery({
    mimeType: attachment.mimeType,
    providerInputMimeTypes: ctx.providerInputMimeTypes,
    ingestibleMimeTypes: deliveryMimeTypes.ingestibleMimeTypes,
    toolReadableMimeTypes: deliveryMimeTypes.toolReadableMimeTypes,
  });
  if (delivery === "ingest") return loadIngestedText(ctx, attachment);
  if (delivery === "tool") return { kind: "block", block: toolOnlyBlock(attachment.fileName) };
  // delivery === "native", or undefined (type no longer attachable at all —
  // e.g. a provider switch away from it with document-ingest-foundation
  // unmounted) both degrade the same way native ever did: placeholder.
  if (
    !ctx.files ||
    !isAttachmentMimeTypeSupported(attachment.mimeType, ctx.providerInputMimeTypes)
  ) {
    return { kind: "block", block: placeholderBlock(attachment.fileName) };
  }
  const storageKey = await resolveStorageKey(ctx.db, ctx.registry, ctx.user, attachment.id);
  if (!storageKey) return { kind: "block", block: placeholderBlock(attachment.fileName) };
  const bytes = await ctx.files.ref(storageKey).read();
  return {
    kind: "block",
    block: contentBlockForBytes(attachment.mimeType, attachment.fileName, bytes),
  };
}

// =============================================================================
// Copy for tool input: a tool handler binds the fileRef it receives to its own
// record, so it gets a fresh unattached copy. The attachment's own fileRef
// belongs to the attachment row and goes away with the conversation.
// =============================================================================

const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});

export type AttachmentCopyTarget = {
  readonly accept?: readonly string[];
  readonly maxSize?: string;
};

export type AttachmentCopyCtx = {
  readonly db: TenantDb;
  readonly registry: Registry;
  readonly files: FileContext;
  readonly user: SessionUser;
};

export type CopiedAttachment = {
  readonly fileRefId: string;
  readonly storageKey: string;
};

/** Bytes are written before the row (same order as the framework upload route), so a failed
 *  create deletes them again here. A successful copy commits on its own and is only undone by
 *  `discardCopiedAttachment`. */
export async function copyAttachmentToUnattachedFileRef(
  ctx: AttachmentCopyCtx,
  args: {
    readonly conversationId: string;
    readonly attachmentId: string;
    readonly target: AttachmentCopyTarget;
  },
): Promise<WriteResult<CopiedAttachment>> {
  const notFound = () =>
    failUnprocessable(AGENT_REASONS.attachmentNotFound, { attachmentId: args.attachmentId });
  const live = await loadLiveAttachment(ctx.db, ctx.registry, ctx.user, args.attachmentId);
  if (
    !live ||
    live.detail.conversationId !== args.conversationId ||
    live.detail.authorId !== ctx.user.id
  ) {
    return notFound();
  }
  const { detail } = live;

  const rejection = validateFile(
    { fileName: detail.fileName, mimeType: detail.mimeType, size: detail.size },
    args.target,
  );
  if (rejection !== null) {
    return failUnprocessable(AGENT_REASONS.attachmentNotAccepted, {
      attachmentId: args.attachmentId,
      rejection,
    });
  }

  const bytes = await ctx.files.ref(live.storageKey).read();
  const copyId = generateId();
  const storageKey = buildStorageKey(
    ctx.user.tenantId,
    "unattached",
    copyId,
    "file",
    detail.fileName,
    copyId,
  );
  await ctx.files.ref(storageKey).write(bytes, detail.mimeType);

  // `ctx.db` is the unbound pool here; an own transaction keeps the event append and the row atomic.
  const created = await runInOwnTransaction(ctx.db, (db) =>
    fileRefExecutor.create(
      {
        id: copyId,
        storageKey,
        fileName: detail.fileName,
        mimeType: detail.mimeType,
        size: bytes.byteLength,
        entityType: null,
        entityId: null,
        fieldName: null,
      },
      ctx.user,
      db,
    ),
  ).catch(async (error: unknown) => {
    // A throwing create (DB error, aborted transaction) never reaches the caller's copy list.
    await ctx.files
      .ref(storageKey)
      .delete()
      .catch(() => undefined);
    throw error;
  });
  if (!created.isSuccess) {
    await ctx.files.ref(storageKey).delete();
    return created;
  }
  return { isSuccess: true, data: { fileRefId: copyId, storageKey } };
}

export type OwnAttachmentBytes = {
  readonly mimeType: string;
  readonly fileName: string;
  readonly bytes: Uint8Array;
};

/** Same ownership rule as the copy for tool input: only the author of a live attachment reads its bytes. */
export async function readOwnAttachmentBytes(
  ctx: AttachmentCopyCtx,
  attachmentId: string,
): Promise<OwnAttachmentBytes | undefined> {
  const live = await loadLiveAttachment(ctx.db, ctx.registry, ctx.user, attachmentId);
  if (!live || live.detail.authorId !== ctx.user.id) return undefined;
  const bytes = await ctx.files.ref(live.storageKey).read();
  return { mimeType: live.detail.mimeType, fileName: live.detail.fileName, bytes };
}

export async function discardCopiedAttachment(
  ctx: AttachmentCopyCtx,
  copy: CopiedAttachment,
): Promise<void> {
  // Bytes first: a failing row delete must not leave them behind.
  await ctx.files.ref(copy.storageKey).delete();
  const deleted = await runInOwnTransaction(ctx.db, (db) =>
    fileRefExecutor.delete({ id: copy.fileRefId }, ctx.user, db),
  );
  if (!deleted.isSuccess) throw reraiseAsKumikoError(deleted.error);
}
