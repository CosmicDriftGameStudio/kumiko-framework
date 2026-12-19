import { inAppTarget } from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import { defineWriteHandler, QnTypes, qn } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

export const NoticeKinds = {
  actionRequired: "action-required",
  reminder: "reminder",
} as const;

const NOTICE_NOTIFICATIONS = {
  [NoticeKinds.actionRequired]: qn("notices", QnTypes.notify, "action-required"),
  [NoticeKinds.reminder]: qn("notices", QnTypes.notify, "reminder"),
} as const;

const NOTICE_TARGET_SCREEN = "tasks:screen:task-list";
// ponytail: fixed names, the sample has no flat entity; a real app reads the record through `db`
export const NOTICE_FLATS: ReadonlyMap<string, string> = new Map([
  ["flat-12", "Wohnung 12, Lindenstraße 4"],
]);

export const noticeSendWrite = defineWriteHandler({
  name: "notice:send",
  schema: z.object({
    to: z.uuid(),
    kind: z.enum([NoticeKinds.actionRequired, NoticeKinds.reminder]),
    title: z.string().min(1),
    detail: z.string().default(""),
    firstName: z.string().default(""),
    buttonLabel: z.string().default(""),
    subjectKey: z.string().min(1).optional(),
    // The flat the notice is about; "Deliveries" names it through notificationSubjectFor.
    flatId: z.string().min(1).optional(),
  }),
  access: {
    openToAll: {
      reason:
        "demo app: any signed-in user may send a notice to a colleague; the walkthrough seed uses it to fill the lists",
    },
  },
  handler: async (event, ctx) => {
    if (ctx.notify === undefined) {
      throw new Error("notice:send needs ctx.notify, mount the delivery feature");
    }
    const { to, kind, title, detail, firstName, buttonLabel, subjectKey, flatId } = event.payload;
    await ctx.notify(NOTICE_NOTIFICATIONS[kind], {
      to,
      idempotencyKey: `${kind}:${to}:${title}`,
      ...(subjectKey !== undefined && { subjectKey }),
      data: {
        title,
        detail,
        ...(kind === NoticeKinds.actionRequired && { firstName, buttonLabel }),
        url: "https://app.example.com/tasks",
        target: inAppTarget(NOTICE_TARGET_SCREEN, flatId),
      },
    });
    return { isSuccess: true, data: {} };
  },
});
