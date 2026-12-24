import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { ungatedDocumentDraftExecutor } from "./entity.ts";

// A handler ctx fits, and so does a system-mode tenant db in an erasure job.
type DraftErasureContext = { readonly db: TenantDb; readonly user: SessionUser };

// Equals the executor's MAX_LIST_LIMIT.
const LIST_PAGE_SIZE = 200;

async function draftIdsOfSubject(
  ctx: DraftErasureContext,
  subject: { readonly subjectType: string; readonly subjectId: string },
): Promise<readonly string[]> {
  const ids: string[] = [];
  for (;;) {
    const page = await ungatedDocumentDraftExecutor.list(
      {
        filters: [
          { field: "subjectType", op: "eq", value: subject.subjectType },
          { field: "subjectId", op: "eq", value: subject.subjectId },
        ],
        limit: LIST_PAGE_SIZE,
        offset: ids.length,
      },
      ctx.user,
      ctx.db,
    );
    ids.push(...page.rows.map((row) => String(row.id)));
    if (page.rows.length < LIST_PAGE_SIZE) return ids;
  }
}

// A draft's body, variables and last change belong to the draft's own key, so the user
// forget run never shreds them: the app calls this when the object the drafts belong to is erased.
// The rows are purged here; the forgotten-keys consumer then erases their keys, so the old events
// become unreadable too.
// Without a mounted KMS the old events are plaintext, so apps that need Art. 17 coverage mount one.
export async function forgetDocumentDraftsOfSubject(
  ctx: DraftErasureContext,
  subject: { readonly subjectType: string; readonly subjectId: string },
): Promise<{ readonly erased: number }> {
  const ids = await draftIdsOfSubject(ctx, subject);
  for (const id of ids) {
    const forgotten = await ungatedDocumentDraftExecutor.forget({ id }, ctx.user, ctx.db);
    if (!forgotten.isSuccess) {
      throw new InternalError({
        message: `[document-draft] draft ${id} could not be forgotten: ${forgotten.error.message}`,
      });
    }
  }
  return { erased: ids.length };
}
