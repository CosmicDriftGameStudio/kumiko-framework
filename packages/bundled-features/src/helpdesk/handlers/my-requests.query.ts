import {
  defineQueryHandler,
  listAllPages,
  MAX_LIST_LIMIT,
} from "@cosmicdrift/kumiko-framework/engine";
import { helpdeskDb, platformActor, replyExecutor, requestExecutor } from "../lib.ts";
import { HelpdeskMyRequestsSchema } from "../payloads.ts";
import { MY_REQUESTS_ACCESS } from "./access.ts";

const ANSWER_PREVIEW_CHARS = 200;

// The screen sends its column names; only these map to request fields, anything else keeps the newest-first default.
const SORT_FIELDS = new Map([
  ["createdAt", "submittedAt"],
  ["status", "status"],
  ["kind", "kind"],
]);
const DEFAULT_SORT_FIELD = "submittedAt";

function previewOf(message: string): string {
  return message.length <= ANSWER_PREVIEW_CHARS
    ? message
    : `${message.slice(0, ANSWER_PREVIEW_CHARS).trimEnd()}…`;
}

export const myRequestsQuery = defineQueryHandler({
  name: "my-requests",
  schema: HelpdeskMyRequestsSchema,
  access: MY_REQUESTS_ACCESS,
  description:
    "Lists the caller's own helpdesk reports, newest first, with status and the latest answer (message and send time only, never the author, channels, attachments or contact data). The user comes from the session; the payload carries no user or tenant.",
  handler: async (event, ctx) => {
    const db = helpdeskDb(ctx);
    const reporterFilter = { field: "reporterUserId", op: "eq", value: event.user.id } as const;
    const requests = await requestExecutor.list(
      {
        filter: reporterFilter,
        sort: SORT_FIELDS.get(event.payload.sort ?? "") ?? DEFAULT_SORT_FIELD,
        sortDirection: event.payload.sortDirection ?? "desc",
        limit: event.payload.limit ?? MAX_LIST_LIMIT,
      },
      platformActor(),
      db,
    );
    const replies = await listAllPages((page) =>
      replyExecutor.list(
        { filter: reporterFilter, sort: "sentAt", sortDirection: "desc", ...page },
        platformActor(),
        db,
      ),
    );
    const latestReplyByRequest = new Map<string, (typeof replies)[number]>();
    for (const reply of replies) {
      if (!latestReplyByRequest.has(reply.requestId)) {
        latestReplyByRequest.set(reply.requestId, reply);
      }
    }
    return {
      rows: requests.rows.map((request) => {
        const reply = latestReplyByRequest.get(request.id);
        return {
          id: request.id,
          kind: request.kind,
          subject: request.subject,
          status: request.status,
          createdAt: request.submittedAt.toString(),
          answeredAt: request.answeredAt?.toString() ?? null,
          lastReply:
            reply === undefined
              ? null
              : { message: reply.message, sentAt: reply.sentAt.toString() },
          replyPreview: reply === undefined ? null : previewOf(reply.message),
        };
      }),
      nextCursor: null,
    };
  },
});
