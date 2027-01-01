import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { listDraftsByScreen } from "../lookup.ts";
import { listDraftsPayloadSchema } from "../schemas.ts";
import { FORM_DRAFT_ACCESS } from "../web/constants.ts";

export type ListDraftsResult = {
  readonly drafts: readonly {
    readonly id: string;
    readonly draftKey: string;
    readonly stepIndex: number;
    readonly savedAt: string;
  }[];
};

type DraftListItem = ListDraftsResult["drafts"][number];

// Two saves landing in the same millisecond tie on savedAt — there's no
// knowable "true" order between them, so `id` only buys a deterministic,
// repeatable result, not chronological accuracy. Compared as instants: as text "12.5Z" sorts
// after "12.512Z", because an instant drops its trailing zeros.
export function byNewestFirst(a: DraftListItem, b: DraftListItem): number {
  return Temporal.Instant.compare(b.savedAt, a.savedAt) || b.id.localeCompare(a.id);
}

// list — the fallback path for resuming a draft whose draftId the client
// lost (new tab, cleared storage, another device): returns just enough to
// pick one (id, draftKey, stepIndex, savedAt), never the blob's `values`.
// Newest first, so the most likely-relevant draft leads.
export const listDraftsQuery = defineQueryHandler({
  name: "list",
  schema: listDraftsPayloadSchema,
  access: FORM_DRAFT_ACCESS,
  description:
    "Lists the calling user's open drafts for one screenId as id, draftKey, stepIndex and savedAt (newest first, without the form values); use it to let a user pick which draft to resume when the client lost the draftId.",
  handler: async (query, ctx): Promise<ListDraftsResult> => {
    const rows = await listDraftsByScreen(
      ctx.db,
      query.user.tenantId,
      query.user.id,
      query.payload.screenId,
    );
    const drafts = rows
      .flatMap((row) =>
        row.draft
          ? [
              {
                id: row.id,
                draftKey: row.draftKey,
                stepIndex: row.draft.stepIndex,
                savedAt: row.draft.savedAt,
              },
            ]
          : [],
      )
      .sort(byNewestFirst)
      // Matches listDraftsByScreen selectMany limit — JS sort cannot push the
      // ceiling into SQL while savedAt lives inside jsonb.
      .slice(0, 200);
    return { drafts };
  },
});
