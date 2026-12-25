// EXT_USER_DATA hooks for the ai-agent-attachment entity (GDPR Art. 20
// export / Art. 17 erasure). Lives apart from ai-agent-attachments so
// consumers without the user-data-rights pipeline don't pull a hard
// dependency. Mirrors ai-agent-turn.userdata-hook.ts — same authorId
// convention, same anonymize-severs-the-link / delete-hard-purges split.
//
// Scope: this entity only links a conversation to an already-uploaded
// fileRef (id, fileName, mimeType, size). The underlying binary + its own
// fileRef row are the framework files feature's GDPR surface, not this
// one's — deleting/anonymizing here never directly touches file_refs or
// storage. They ARE covered transitively now that attachment-store.ts's
// `file` field is `personal: { of: "authorId" }`: under strategy="delete"
// the framework's own `fileRefDeleteHook` (kumiko-bundled-features)
// independently hard-deletes the linked fileRef row + binary, because it
// resolves that field as the author's personal data. Under
// strategy="anonymize" `fileRefDeleteHook` only severs `insertedById` on
// ALL fileRefs regardless of field annotation — the fileRef row and binary
// survive, same as this hook's own anonymize branch below; a later replay
// still finds the file (nothing was deleted, so no placeholder is expected
// there).
//
// document-ingest-foundation's documentExtract rides the same fileRef
// lifecycle, never this entity's directly: strategy="delete"
// cascades fileRef → document-ingest-foundation's own
// forgetExtractsForFileRef (reacting to fileRef.deleted/forgotten), so the
// extract is purged too. strategy="anonymize" deletes nothing, so the
// extract's ciphertext row survives untouched — but resolveLiveFileRefId
// (attachment-store.ts) resolves the fileRef through THIS entity's own
// authorId-scoped `.detail()`, and this hook just severed that authorId to
// null. A later `stream:turn`/`attachment-status` call from the (former)
// owner can no longer resolve the row at all, so the extract's text is
// unreachable through ai-agent from that point on — not deleted, just
// orphaned, same "intact but unreadable" outcome as the PII-erased file
// field above.

import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import {
  aiAgentAttachmentEntity,
  aiAgentAttachmentTableFromRegistry,
} from "../attachment-store.ts";
import { ATTACHMENT_ENTITY_NAME } from "../attachments.ts";

export const aiAgentAttachmentExportHook: UserDataExportHook = async (ctx) => {
  const table = aiAgentAttachmentTableFromRegistry(ctx.registry);
  const rows = await selectMany<Record<string, unknown>>(ctx.db, table, {
    tenantId: ctx.tenantId,
    authorId: ctx.userId,
  });
  if (rows.length === 0) return null;
  return { entity: ATTACHMENT_ENTITY_NAME, rows };
};

// "delete": hard-purge the user's own attachment rows.
// "anonymize": sever the author link only — the row (and the turn history
// referencing its id) survives, same rationale as ai-agent-turn.
export const aiAgentAttachmentDeleteHook: UserDataDeleteHook = async (ctx, strategy) => {
  const table = aiAgentAttachmentTableFromRegistry(ctx.registry);
  const executor = createEventStoreExecutor(table, aiAgentAttachmentEntity, {
    entityName: ATTACHMENT_ENTITY_NAME,
  });
  const systemUser = createSystemUser(ctx.tenantId);
  const rows = await selectMany<{ id: string }>(ctx.db, table, {
    tenantId: ctx.tenantId,
    authorId: ctx.userId,
  });

  if (strategy === "anonymize") {
    for (const row of rows) {
      const result = await executor.update(
        { id: row.id, changes: { authorId: null } },
        systemUser,
        ctx.db,
        { skipOptimisticLock: true },
      );
      if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
    }
    // skip: anonymize strategy is fully handled above (authorId severed on
    // every row) — must not also fall into the hard-delete/forget loop below.
    return;
  }

  for (const row of rows) {
    const result = await executor.forget({ id: row.id }, systemUser, ctx.db);
    if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
  }
};
