import { defineQueryHandler, MAX_LIST_LIMIT } from "@cosmicdrift/kumiko-framework/engine";
import { mapWithConcurrency } from "@cosmicdrift/kumiko-framework/utils";
import { helpdeskDb, platformActor, replyExecutor, requestExecutor } from "../lib.ts";
import { HelpdeskMyRequestsSchema } from "../payloads.ts";
import { MY_REQUESTS_ACCESS } from "./access.ts";

// The screen sends its column names; only these map to request fields, anything else keeps the newest-first default.
const SORT_FIELDS = new Map([
  ["createdAt", "submittedAt"],
  ["status", "status"],
  ["kind", "kind"],
]);
const DEFAULT_SORT_FIELD = "submittedAt";
const LATEST_REPLY_CONCURRENCY = 4;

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
        ...(event.payload.cursor !== undefined && { cursor: event.payload.cursor }),
      },
      platformActor(),
      db,
    );
    const answeredRequestIds = requests.rows
      .filter((request) => request.answeredAt !== null && request.answeredAt !== undefined)
      .map((request) => request.id);
    const latestReplies = await mapWithConcurrency(
      answeredRequestIds,
      LATEST_REPLY_CONCURRENCY,
      async (requestId) => {
        const latest = await replyExecutor.list(
          {
            filter: { field: "requestId", op: "eq", value: requestId },
            sort: "sentAt",
            sortDirection: "desc",
            limit: 1,
          },
          platformActor(),
          db,
        );
        return [requestId, latest.rows[0]] as const;
      },
    );
    const latestReplyByRequest = new Map(latestReplies);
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
          replyMessage: reply?.message ?? null,
        };
      }),
      nextCursor: requests.nextCursor ?? null,
    };
  },
});
