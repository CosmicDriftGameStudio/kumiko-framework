import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { NotFoundError } from "@cosmicdrift/kumiko-framework/errors";
import { helpdeskDb, platformActor, requestExecutor } from "../lib.ts";
import { HelpdeskIdSchema } from "../payloads.ts";
import { HELPDESK_REQUEST_ENTITY } from "../web/constants.ts";
import { MY_REQUESTS_ACCESS } from "./access.ts";

export async function ownRequest(db: ReturnType<typeof helpdeskDb>, id: string, userId: string) {
  const request = await requestExecutor.detail({ id }, platformActor(), db);
  // Someone else's request reads as missing, so ids cannot be probed.
  if (!request || request.reporterUserId !== userId) {
    throw new NotFoundError(HELPDESK_REQUEST_ENTITY, id);
  }
  return request;
}

export const myRequestQuery = defineQueryHandler({
  name: "my-request",
  schema: HelpdeskIdSchema,
  access: MY_REQUESTS_ACCESS,
  description:
    "Head of one helpdesk report the caller filed themselves (subject, kind, status, send time); any other id reads as not found.",
  handler: async (event, ctx) => {
    const request = await ownRequest(helpdeskDb(ctx), event.payload.id, event.user.id);
    return {
      id: request.id,
      requestId: request.id,
      subject: request.subject,
      kind: request.kind,
      status: request.status,
      createdAt: request.submittedAt.toString(),
    };
  },
});
