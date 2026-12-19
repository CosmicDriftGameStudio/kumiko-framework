// A notice that a person can have collected into one mail.
//
// `deadline-near` is a `notice` whose time to live is a week, so a person may choose "Collected"
// for it. The handler passes `priority` through: a critical one is sent at once and alone, the
// rest waits for the next collected mail. `target` names the record: the app turns it into the mail's
// button and into the line "Concerns" of the delivery log.
//
// The feature needs `r.systemScope()` for the same reason as `escalation.ts`: it is the only way to
// call `ctx.notify` for another user from a handler that holds no data of its own.

import {
  defineFeature,
  type NotifyPriority,
  QnTypes,
  qn,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

export const DEADLINE_SCREEN = "deadline-desk:screen:deadline";
export const DEADLINE_NEAR = qn("deadline-desk", QnTypes.notify, "deadline-near");

const PRIORITIES = ["critical", "normal", "low"] as const satisfies readonly NotifyPriority[];

export const deadlineFeature = defineFeature("deadline-desk", (r) => {
  r.requires({ features: ["delivery"] });
  r.systemScope();

  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals that wait for you." },
    },
  });

  r.notification({
    name: "deadline-near",
    variables: {
      title: templateVariable.text({ required: true }),
      body: templateVariable.text({ required: true }),
    },
    template: {
      en: {
        body: '<h1><span data-variable="title"></span></h1><p><span data-variable="body"></span></p>',
      },
    },
    meta: { en: { subject: "A deadline needs you" } },
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 7 * 24 * 60,
    },
    templates: {
      inApp: (data) => ({ title: String(data["title"]), body: String(data["body"]) }),
    },
  });

  r.writeHandler({
    name: "deadline:remind",
    schema: z.object({
      userId: z.uuid(),
      deadlineId: z.string().min(1),
      title: z.string(),
      body: z.string(),
      priority: z.enum(PRIORITIES).default("normal"),
    }),
    handler: async (event, ctx) => {
      if (ctx.notify === undefined) {
        throw new Error("deadline:remind needs ctx.notify, mount the delivery feature");
      }
      const { userId, deadlineId, title, body, priority } = event.payload;
      await ctx.notify(DEADLINE_NEAR, {
        to: userId,
        priority,
        data: { title, body, target: { screenId: DEADLINE_SCREEN, entityId: deadlineId } },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["Admin"] },
    systemScope: true,
  });
});
