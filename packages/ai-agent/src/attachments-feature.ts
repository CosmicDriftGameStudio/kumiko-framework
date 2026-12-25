// kumiko-feature-version: 1
//
// ai-agent-attachments — opt-in add-on unlocking file attachments (PDF,
// image, CSV, TXT, and — when document-ingest-foundation has a mounted
// provider for them — DOCX/DOC) on ai-agent turns. Mounting this feature
// registers the `ai-agent-attachment` entity and exposes `attach`: it binds
// an already-uploaded fileRef (via the framework's generic `POST /api/files`)
// to a conversation, after re-verifying everything the client claims —
// uploader identity, conversation ownership, declared type vs. actual
// magic bytes, per-type size cap (and, for ingest-delivery types, the
// winning provider's own size cap), and the conversation-wide attachment
// budget. ai-agent's own feature.ts detects this feature's presence via
// `ctx.registry.features.has(AI_AGENT_ATTACHMENTS_FEATURE_NAME)` (a literal
// string, never a cross-package import) — same opt-in pattern as
// ai-agent-edit.

import { listIngestibleMimeTypes } from "@cosmicdrift/kumiko-bundled-features/document-ingest-foundation";
import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  defineWriteHandler,
  type FeatureDefinition,
  type HandlerContext,
  type SessionUser,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  failUnprocessable,
  type WriteErrorInfo,
  type WriteFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import {
  bindPendingFileRef,
  type FileContext,
  fileRefEntity,
  fileRefsTable,
  loadPendingFileRef,
  normalizeMimeType,
  type PendingFileRef,
} from "@cosmicdrift/kumiko-framework/files";
import * as z from "zod";
import {
  type AiAgentAttachmentSummaryRow,
  aiAgentAttachmentEntity,
  aiAgentAttachmentTableFromRegistry,
  attachmentBytesMatchMimeType,
  loadAttachmentsForConversation,
  resolveIngestProviderForMimeType,
} from "./attachment-store.ts";
import { listToolReadableMimeTypes } from "./attachment-tool-readable.ts";
import {
  AI_AGENT_ATTACHMENTS_FEATURE_NAME,
  ATTACH_QN,
  ATTACHMENT_ENTITY_NAME,
  ATTACHMENT_FILE_FIELD,
  type AttachmentRef,
  type AttachmentTypeSpec,
  attachmentTypeForExtension,
  effectiveAttachmentTypes,
  MAX_ATTACHMENT_BYTES_PER_CONVERSATION,
  MAX_ATTACHMENTS_PER_CONVERSATION,
  resolveAttachmentDelivery,
} from "./attachments.ts";
import { type CallerAccess, callerAccessFor, callerRolesWith } from "./constants.ts";
import { foreignTurnIn, loadTurns } from "./conversation-ownership.ts";
import { resolveAgentPromptAndProvider } from "./prompt-and-provider.ts";
import { AGENT_REASONS } from "./types.ts";

const attachSchema = z.object({
  // Minted by the client up front: becomes the `ai-agent-attachment` row's id
  // and is what the turn later sends. The file is uploaded as a pending
  // upload (no entityId, the record does not exist yet); `fileRefId` names
  // that upload and this handler binds it to `attachmentId`.
  attachmentId: z.uuid(),
  fileRefId: z.uuid(),
  conversationId: z.uuid(),
});
type AttachPayload = z.infer<typeof attachSchema>;

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot === -1 ? "" : fileName.slice(dot + 1).toLowerCase();
}

/** A race (double-submit) loses the entity's own aggregate-id uniqueness in
 *  the event store below `exec.create` — same pattern as feature.ts's
 *  `isProposalClaimSeqConflict`/`isPermissionRuleRaceConflict`. */
function isAttachmentCreateRaceConflict(error: WriteErrorInfo): boolean {
  return error.code === "version_conflict" || error.code === "unique_violation";
}

/** SECURITY: conversationId is client-supplied — same ownership guard as
 *  every ai-agent entry point, plus the case a turn-only check misses: a
 *  conversation with no turns yet (first message) can still carry another
 *  user's attachment rows. */
// Arbitrary, only has to differ from other pg_advisory_xact_lock namespaces in the database.
const CONVERSATION_ATTACHMENT_LOCK_NAMESPACE = 0x41_47_41_54;

async function checkConversationAccess(
  ctx: HandlerContext,
  user: SessionUser,
  conversationId: string,
): Promise<WriteResult<{ readonly existing: readonly AiAgentAttachmentSummaryRow[] }>> {
  const turns = await loadTurns(ctx, conversationId);
  if (foreignTurnIn(turns, user.id)) {
    return failUnprocessable(AGENT_REASONS.conversationForbidden, { conversationId });
  }
  const existing = await loadAttachmentsForConversation(ctx.db, ctx.registry, conversationId);
  const foreignAttachment = existing.find(
    (row) => row.authorId !== null && row.authorId !== user.id,
  );
  if (foreignAttachment) {
    return failUnprocessable(AGENT_REASONS.attachmentForbidden, { conversationId });
  }
  return { isSuccess: true, data: { existing } };
}

/** The framework helper finds the caller's own pending (never bound) upload for the attachment
 *  field; a fileRef of another user or tenant, or one already bound, is indistinguishable from a
 *  missing one. id/storageKey/mimeType/size are never PII (see file-ref-entity.ts), but
 *  `fileName` IS `personal: "self"` and may be ciphertext at rest under a configured KMS, so it's
 *  decrypted via `.detail()`, never read off the pending row. */
async function loadUploadedFileRef(
  ctx: HandlerContext,
  user: SessionUser,
  ids: { readonly fileRefId: string; readonly attachmentId: string },
): Promise<WriteResult<{ readonly fileRef: PendingFileRef; readonly fileName: string }>> {
  const { attachmentId } = ids;
  const fileRef = await loadPendingFileRef({
    fileRefId: ids.fileRefId,
    entityName: ATTACHMENT_ENTITY_NAME,
    fieldName: ATTACHMENT_FILE_FIELD,
    user,
    db: ctx.db,
  });
  if (!fileRef) {
    return failUnprocessable(AGENT_REASONS.attachmentNotFound, { attachmentId });
  }

  const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
    entityName: "fileRef",
  });
  const fileRefDetail = await fileRefExecutor.detail({ id: fileRef.id }, user, ctx.db);
  const fileName = fileRefDetail?.["fileName"];
  if (typeof fileName !== "string" || fileName.length === 0) {
    return failUnprocessable(AGENT_REASONS.attachmentNotFound, { attachmentId });
  }
  return { isSuccess: true, data: { fileRef, fileName } };
}

/** Rejects against the EFFECTIVE type list (the tenant's current provider
 *  UNION whatever document-ingest-foundation can extract, if mounted) — not
 *  the static AI_AGENT_ATTACHMENT_TYPES superset — nothing gets silently
 *  accepted here only to degrade to a placeholder later. Same
 *  `resolveAttachmentDelivery` combinator `resolveOne` uses for replay, so
 *  the two can never disagree about what's attachable. For ingest delivery,
 *  the winning provider's OWN `maxFileBytes` (usually tighter than the
 *  agent's static per-type cap) additionally gates here — a file the agent
 *  would accept but the provider would refuse is rejected before it ever
 *  reaches the ingest job, never silently skipped there. */
async function validateAttachmentTypeAndSize(
  ctx: HandlerContext,
  user: SessionUser,
  args: {
    readonly fileName: string;
    readonly mimeType: string;
    readonly size: number;
    readonly attachmentId: string;
  },
): Promise<WriteResult<{ readonly typeSpec: AttachmentTypeSpec }>> {
  const { provider } = await resolveAgentPromptAndProvider(ctx, user.tenantId, ATTACH_QN, "image");
  const ingestibleMimeTypes = new Set(listIngestibleMimeTypes(ctx.registry));
  const toolReadableMimeTypes = new Set(listToolReadableMimeTypes(ctx.registry));
  const allowedExtensions = effectiveAttachmentTypes(
    provider.capabilities.inputMimeTypes,
    ingestibleMimeTypes,
    toolReadableMimeTypes,
  ).map((type) => type.extension);

  const extension = extensionOf(args.fileName);
  const typeSpec = attachmentTypeForExtension(extension);
  if (!typeSpec) {
    return failUnprocessable(AGENT_REASONS.attachmentTypeInvalid, { extension, allowedExtensions });
  }
  if (args.size > typeSpec.maxBytes) {
    return failUnprocessable(AGENT_REASONS.attachmentTooLarge, {
      size: args.size,
      maxBytes: typeSpec.maxBytes,
    });
  }
  const delivery = resolveAttachmentDelivery({
    mimeType: typeSpec.mimeType,
    providerInputMimeTypes: provider.capabilities.inputMimeTypes,
    ingestibleMimeTypes,
    toolReadableMimeTypes,
  });
  if (delivery === undefined) {
    return failUnprocessable(AGENT_REASONS.attachmentTypeInvalid, {
      mimeType: typeSpec.mimeType,
      allowedMimeTypes: provider.capabilities.inputMimeTypes,
      allowedExtensions,
    });
  }
  if (delivery === "ingest") {
    // Mirrors the foundation's own dispatch exactly (requestIngestForFileRef,
    // document-ingest-foundation/feature.ts): it keys off the STORED fileRef
    // mimeType, normalized, never the extension-derived typeSpec.mimeType. A
    // client that uploaded raw bytes with a mismatched declared mimeType
    // (non-Bun client; the framework's upload route checks the bytes against
    // the extension, never against the declared mimeType)
    // would otherwise pass attach only to be silently `skipped` by the
    // foundation's MSP — no extract ever appears, "reading" forever. Not
    // reachable over this repo's own HTTP stack (Bun derives File.type from
    // the filename extension at multipart-parse time, see the "declared
    // mimeType doesn't match" note in the attach test file), but the
    // dispatch keys differ in principle and a future/foreign client could.
    const normalizedFileRefMimeType = normalizeMimeType(args.mimeType);
    const ingestProvider = resolveIngestProviderForMimeType(
      ctx.registry,
      normalizedFileRefMimeType,
    );
    if (!ingestProvider || normalizedFileRefMimeType !== typeSpec.mimeType) {
      return failUnprocessable(AGENT_REASONS.attachmentTypeInvalid, {
        mimeType: args.mimeType,
        allowedExtensions,
      });
    }
    if (args.size > ingestProvider.maxFileBytes) {
      return failUnprocessable(AGENT_REASONS.attachmentTooLarge, {
        size: args.size,
        maxBytes: ingestProvider.maxFileBytes,
      });
    }
  }
  return { isSuccess: true, data: { typeSpec } };
}

/** Duplicate-check is by the entity's own id (set to attachmentId at create
 *  below), tenant-wide rather than per-conversation. Re-attaching the same
 *  fileRef is rejected earlier: a bound fileRef is no longer a pending upload.
 *  This is the fast, user-facing path; a race (double-submit) still lands on
 *  `attachmentDuplicate` via `isAttachmentCreateRaceConflict` at create. */
async function checkBudgetAndDuplicate(
  ctx: HandlerContext,
  args: {
    readonly attachmentId: string;
    readonly fileSize: number;
    readonly existing: readonly AiAgentAttachmentSummaryRow[];
  },
): Promise<WriteFailure | undefined> {
  const table = aiAgentAttachmentTableFromRegistry(ctx.registry);
  const [duplicate] = await selectMany<{ readonly id: string }>(ctx.db, table, {
    id: args.attachmentId,
  });
  if (duplicate) {
    return failUnprocessable(AGENT_REASONS.attachmentDuplicate, {
      attachmentId: args.attachmentId,
    });
  }
  if (args.existing.length >= MAX_ATTACHMENTS_PER_CONVERSATION) {
    return failUnprocessable(AGENT_REASONS.attachmentBudgetExceeded, {
      limit: MAX_ATTACHMENTS_PER_CONVERSATION,
    });
  }
  const bytesUsed = args.existing.reduce((sum, row) => sum + row.size, 0);
  if (bytesUsed + args.fileSize > MAX_ATTACHMENT_BYTES_PER_CONVERSATION) {
    return failUnprocessable(AGENT_REASONS.attachmentBudgetExceeded, {
      limit: MAX_ATTACHMENT_BYTES_PER_CONVERSATION,
    });
  }
  return undefined;
}

/** The declared/extension-derived mime type must match the actual bytes,
 *  guarding against a renamed upload slipping past validateFile's
 *  extension+client-mime check at POST /api/files. `files` is narrowed to
 *  non-optional by the handler's own `ctx.files` guard before this runs. */
async function verifyMagicBytes(
  files: FileContext,
  args: {
    readonly storageKey: string;
    readonly mimeType: AttachmentTypeSpec["mimeType"];
    readonly attachmentId: string;
  },
): Promise<WriteFailure | undefined> {
  const bytes = await files.ref(args.storageKey).read();
  if (!attachmentBytesMatchMimeType(args.mimeType, bytes)) {
    return failUnprocessable(AGENT_REASONS.attachmentContentInvalid, {
      attachmentId: args.attachmentId,
    });
  }
  return undefined;
}

async function createAttachmentRow(
  ctx: HandlerContext,
  user: SessionUser,
  payload: AttachPayload,
  args: {
    readonly fileRef: PendingFileRef;
    readonly fileName: string;
    readonly typeSpec: AttachmentTypeSpec;
  },
): Promise<WriteResult<AttachmentRef>> {
  const table = aiAgentAttachmentTableFromRegistry(ctx.registry);
  const exec = createEventStoreExecutor(table, aiAgentAttachmentEntity, {
    entityName: ATTACHMENT_ENTITY_NAME,
  });
  const result = await exec.create(
    {
      id: payload.attachmentId,
      conversationId: payload.conversationId,
      file: args.fileRef.id,
      fileName: args.fileName,
      mimeType: args.typeSpec.mimeType,
      size: args.fileRef.size,
      authorId: user.id,
    },
    user,
    ctx.db,
  );
  if (!result.isSuccess) {
    if (isAttachmentCreateRaceConflict(result.error)) {
      return failUnprocessable(AGENT_REASONS.attachmentDuplicate, {
        attachmentId: payload.attachmentId,
      });
    }
    return result;
  }
  // Same transaction as the row create: a failed bind rolls the attachment back. The loser of a
  // parallel attach of the same fileRef fails (not throws) so that rollback still happens.
  const bound = await bindPendingFileRef({
    fileRefId: args.fileRef.id,
    entityName: ATTACHMENT_ENTITY_NAME,
    fieldName: ATTACHMENT_FILE_FIELD,
    user,
    db: ctx.db,
    entityId: payload.attachmentId,
  });
  if (bound !== "bound") {
    return failUnprocessable(AGENT_REASONS.attachmentNotFound, {
      attachmentId: payload.attachmentId,
    });
  }
  return {
    isSuccess: true,
    data: {
      id: payload.attachmentId,
      fileName: args.fileName,
      mimeType: args.typeSpec.mimeType,
      size: args.fileRef.size,
    },
  };
}

export function buildAttachHandler(callerAccess: CallerAccess) {
  return defineWriteHandler({
    name: "attach",
    schema: attachSchema,
    ...callerAccess,
    // Triggered by the composer's upload UI, never by the agent's own tool
    // loop — same convention as transcribe.ts.
    agent: { expose: false },
    rateLimit: { per: "user+handler", limit: 30, windowSeconds: 60 },
    handler: async (event, ctx: HandlerContext): Promise<WriteResult<AttachmentRef>> => {
      const payload = event.payload;
      const user = event.user;
      const files = ctx.services.files;
      if (!files) return failUnprocessable(AGENT_REASONS.attachmentsDisabled);

      // Held until commit: parallel attaches queue here, so each one's budget check sees the rows the
      // earlier ones created instead of all passing against the same stale count.
      await ctx.db.advisoryXactLock(CONVERSATION_ATTACHMENT_LOCK_NAMESPACE, payload.conversationId);
      const access = await checkConversationAccess(ctx, user, payload.conversationId);
      if (!access.isSuccess) return access;

      const uploaded = await loadUploadedFileRef(ctx, user, {
        fileRefId: payload.fileRefId,
        attachmentId: payload.attachmentId,
      });
      if (!uploaded.isSuccess) return uploaded;
      const { fileRef, fileName } = uploaded.data;

      const validated = await validateAttachmentTypeAndSize(ctx, user, {
        fileName,
        mimeType: fileRef.mimeType,
        size: fileRef.size,
        attachmentId: payload.attachmentId,
      });
      if (!validated.isSuccess) return validated;
      const { typeSpec } = validated.data;

      const budgetFailure = await checkBudgetAndDuplicate(ctx, {
        attachmentId: payload.attachmentId,
        fileSize: fileRef.size,
        existing: access.data.existing,
      });
      if (budgetFailure) return budgetFailure;

      const magicByteFailure = await verifyMagicBytes(files, {
        storageKey: fileRef.storageKey,
        mimeType: typeSpec.mimeType,
        attachmentId: payload.attachmentId,
      });
      if (magicByteFailure) return magicByteFailure;

      return createAttachmentRow(ctx, user, payload, {
        fileRef,
        fileName,
        typeSpec,
      });
    },
  });
}

export type AiAgentAttachmentsFeatureOptions = {
  /** Roles besides User/TenantAdmin/SystemAdmin that may attach files — pass the same list as
   *  `additionalCallerRoles` of `createAiAgentFeature`. */
  readonly additionalCallerRoles?: readonly string[];
};

export function createAiAgentAttachmentsFeature(
  options: AiAgentAttachmentsFeatureOptions = {},
): FeatureDefinition {
  return defineFeature(AI_AGENT_ATTACHMENTS_FEATURE_NAME, (r) => {
    r.describe(
      "Opt-in add-on for ai-agent: lets a caller attach a PDF/image/CSV/TXT/DOCX/DOC file (already uploaded via POST /api/files) to a conversation, so the agent reads it as part of the prompt — DOCX/DOC only when a document-ingest-foundation provider for them is mounted.",
    );
    r.uiHints({ displayLabel: "AI Agent — Attachments", category: "ai", recommended: false });
    r.requires({ features: ["ai-agent"] });
    r.entity(aiAgentAttachmentEntity);
    r.writeHandler(
      buildAttachHandler(callerAccessFor(callerRolesWith(options.additionalCallerRoles))),
    );
  });
}

export { aiAgentAttachmentTableFromRegistry };
