import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { helpdeskDb, listRepliesOf } from "../lib.ts";
import { helpdeskThreadAuthors } from "../mail.ts";
import { HelpdeskIdSchema } from "../payloads.ts";
import { MY_REQUESTS_ACCESS } from "./access.ts";
import { ownRequest } from "./my-request.query.ts";

export function createMyThreadQuery(appName: string) {
  return defineQueryHandler({
    name: "my-thread",
    schema: HelpdeskIdSchema,
    access: MY_REQUESTS_ACCESS,
    description:
      "The conversation of one helpdesk report the caller filed themselves, oldest first: their report, the answers and their follow-ups, with the number of attached files. Operators appear as the app's team, never by name.",
    handler: async (event, ctx) => {
      const db = helpdeskDb(ctx);
      const request = await ownRequest(db, event.payload.id, event.user.id);
      const authors = helpdeskThreadAuthors(appName, ctx.locale);
      const replies = await listRepliesOf(db, request.id);
      const entries = [{ ...request, sentAt: request.submittedAt, fromReporter: true }, ...replies];
      return {
        rows: entries.map((entry) => ({
          id: entry.id,
          author: entry.fromReporter ? authors.self : authors.team,
          sentAt: entry.sentAt.toString(),
          message: authors.withFiles(entry.message, entry.fileIds?.length ?? 0),
        })),
        nextCursor: null,
      };
    },
  });
}
