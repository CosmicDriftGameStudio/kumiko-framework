import { type AccessRule, defineWriteHandler, isUuid } from "@cosmicdrift/kumiko-framework/engine";
import { ValidationError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { decryptStoredPii, denyUnlessJoinRowParentVisible } from "../../shared/index.ts";
import { tenantMembershipsTable } from "../../tenant/index.ts";
import { USER_FEATURE, userTable } from "../../user/index.ts";
import { type noteEntryExecutor, noteMentionExecutor } from "../executor.ts";
import { addNotePayloadSchema } from "../schemas.ts";

// add-note — appends a note-entry to (entityType, entityId). authorId is
// NEVER read from the payload: it is always the authenticated caller
// (event.user.id), so a note can't be authored as someone else. No update or
// delete counterpart is registered — see entity.ts for why append-only is
// deliberate.
//
// entityType/entityId are never trusted client input: entityType must name a
// registered entity, and the row must be visible to the caller through that
// entity's own read path (tenant scope plus its `access.read` ownership).
// Both the field names and the `parents` allowlist come from the
// entity's own `parentRef` declaration, which the read gate reads too —
// see shared/parent-visibility.ts.
export function createAddNoteHandler(access: AccessRule, entryExecutor: typeof noteEntryExecutor) {
  return defineWriteHandler({
    name: "add-note",
    schema: addNotePayloadSchema,
    access,
    description:
      "Appends a note to one host entity's history, stamping the author from the authenticated caller rather than the payload; use it for every remark and correction alike, because entries can never be edited or removed afterwards.",
    handler: async (event, ctx) => {
      const payload = event.payload;

      const denied = await denyUnlessJoinRowParentVisible(
        ctx.registry,
        "note-entry",
        payload,
        event.user,
        ctx.db,
      );
      if (denied) return denied;

      // A mention of a non-member would leave a note body about that person out of reach of
      // their forget run, which only visits the tenants they are a member of.
      const mentionedUserIds = [...new Set(payload.mentions ?? [])];
      if (mentionedUserIds.length > 0) {
        const memberRows = await ctx.db.selectMany<{ userId: string }>(tenantMembershipsTable, {
          userId: { in: mentionedUserIds },
        });
        const memberIds = new Set(memberRows.map((row) => row.userId));
        if (mentionedUserIds.some((userId) => !memberIds.has(userId))) {
          return writeFailure(
            new ValidationError({
              fields: [{ path: "mentions", code: "custom", i18nKey: "errors.validation.custom" }],
            }),
          );
        }
      }

      let authorName: string | null = null;
      try {
        // Reads the caller's own row through the tenancy-global user table: no unsafeRaw grant,
        // so the lookup also works in a token session. A failed statement would abort the
        // surrounding transaction, so nothing is asked that must fail: no user feature means no
        // table, and an id that is no uuid has no row.
        const userRow =
          ctx.registry.features.has(USER_FEATURE) && isUuid(event.user.id)
            ? await ctx.db
                .global(userTable)
                .fetchOne<{ displayName: string | null }>({ id: event.user.id })
            : undefined;
        if (userRow?.displayName) {
          authorName = await decryptStoredPii(
            userRow.displayName,
            "displayName",
            "notes-history:add-note",
          );
        }
      } catch (e) {
        ctx.obs.log?.warn("notes-history: authorName lookup failed", {
          error: e,
          userId: event.user.id,
        });
        authorName = null;
      }

      const { mentions, ...notePayload } = payload;
      const created = await entryExecutor.create(
        { ...notePayload, authorId: event.user.id, authorName },
        event.user,
        ctx.db,
      );
      if (!created.isSuccess) return created;

      // Same tx as the note create above (ctx.db) — a mention-row failure
      // rolls the note back with it, same as the framework's own nested-write
      // parent+child pattern (dispatch-write.ts).
      for (const subjectId of mentionedUserIds) {
        const mentionResult = await noteMentionExecutor.create(
          { noteId: created.data.id, subjectId },
          event.user,
          ctx.db,
        );
        if (!mentionResult.isSuccess) return mentionResult;
      }

      return created;
    },
  });
}
