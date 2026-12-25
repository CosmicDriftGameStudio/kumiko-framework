import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { NotFoundError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  forwardHelpdeskRequest,
  helpdeskDb,
  platformActor,
  replyExecutor,
  requestExecutor,
  runBestEffort,
} from "../lib.ts";
import { REPORT_RATE_LIMIT } from "../options.ts";
import { HelpdeskWriteBackSchema } from "../payloads.ts";
import {
  HELPDESK_REPLY_CHANNELS,
  HELPDESK_REPLY_ENTITY,
  HELPDESK_REQUEST_ENTITY,
  HELPDESK_STATUS,
  HelpdeskScreens,
} from "../web/constants.ts";
import { WRITE_BACK_ACCESS } from "./access.ts";
import { takeOverUploads } from "./take-over-uploads.ts";

export type HelpdeskWriteBackData = { readonly kind: "written-back"; readonly id: string };

export const writeBackHandler = defineWriteHandler<
  "write-back",
  typeof HelpdeskWriteBackSchema,
  HelpdeskWriteBackData
>({
  name: "write-back",
  schema: HelpdeskWriteBackSchema,
  access: WRITE_BACK_ACCESS,
  rateLimit: REPORT_RATE_LIMIT,
  agent: { expose: false },
  description:
    "A signed-in reporter writes back on a request they filed themselves: stores the message and files in the thread, sets the request to open again (also when it was done) and tells the SystemAdmins.",
  handler: async (event, ctx) => {
    const { requestId, message } = event.payload;
    const db = helpdeskDb(ctx);
    const request = await requestExecutor.detail({ id: requestId }, platformActor(), db);
    // Someone else's request reads as missing, so ids cannot be probed.
    if (!request || request.reporterUserId !== event.user.id) {
      return writeFailure(new NotFoundError(HELPDESK_REQUEST_ENTITY, requestId));
    }

    const replyId = generateId();
    const uploaded = await takeOverUploads(ctx, {
      user: event.user,
      screen: HelpdeskScreens.writeBack,
      entityType: HELPDESK_REPLY_ENTITY,
      entityId: replyId,
      fileIds: event.payload.fileIds ?? [],
    });
    if (!uploaded.isSuccess) return uploaded;
    const fileIds = uploaded.data;

    const created = await replyExecutor.create(
      {
        id: replyId,
        requestId,
        reporterUserId: event.user.id,
        fromReporter: true,
        message,
        authorUserId: event.user.id,
        // The display name is personal data and this column is plain text; readers take the request's name.
        authorName: event.user.id,
        ...(fileIds.length > 0 && { fileIds }),
        channels: HELPDESK_REPLY_CHANNELS.Email,
        sentAt: ctx.tz.now(),
      },
      platformActor(),
      db,
    );
    if (!created.isSuccess) return created;

    const reopened = await requestExecutor.update(
      {
        id: requestId,
        version: request.version,
        changes: { status: HELPDESK_STATUS.Open, closedAt: null },
      },
      platformActor(),
      db,
    );
    if (!reopened.isSuccess) return reopened;

    await runBestEffort(ctx, "forward follow-up", () =>
      forwardHelpdeskRequest(ctx, requestId, replyId),
    );

    return { isSuccess: true, data: { kind: "written-back", id: replyId } };
  },
});
