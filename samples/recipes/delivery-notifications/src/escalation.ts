// Withdrawing a notification whose occasion fell away.
//
// `ticket:escalate` tells the assignee that a ticket is overdue and names the occasion with
// `subjectKey`. `ticket:resolve` is the one call an app makes when the occasion is gone: the mail
// that still waits is not sent, the in-app message shows as resolved and a later push for the
// same key replaces the old one on the lock screen.
//
// The feature needs `r.systemScope()`: the withdraw command is for the system role only, and
// only a system-scoped handler may call it through `ctx.dispatch.writeAs`. A system-scoped
// feature has no `ctx.db`, so it stays apart from the feature that stores the tickets.

import { DeliveryHandlers } from "@cosmicdrift/kumiko-bundled-features/delivery";
import {
  createSystemUser,
  defineFeature,
  QnTypes,
  qn,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

export const TICKET_OVERDUE = qn("support-escalation", QnTypes.notify, "ticket-overdue");

export const overdueSubjectKey = (ticketId: string) => `ticket-overdue:${ticketId}`;

export const escalationFeature = defineFeature("support-escalation", (r) => {
  r.requires({ features: ["delivery"] });
  r.systemScope();

  r.translations({
    keys: {
      "delivery.category.ticket-alerts.label": { en: "Ticket alerts" },
      "delivery.category.ticket-alerts.hint": { en: "Tickets that are overdue." },
    },
  });

  r.notification({
    name: "ticket-overdue",
    variables: { title: templateVariable.text({ required: true }) },
    template: {
      en: { body: '<h1>Overdue: <span data-variable="title"></span></h1>' },
    },
    meta: { en: { subject: "A ticket is overdue" } },
    catalog: {
      kind: "notice",
      category: "ticket-alerts",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
    templates: {
      inApp: (data) => ({ title: `Overdue: ${data["title"]}`, body: "Please have a look." }),
    },
  });

  r.writeHandler({
    name: "ticket:escalate",
    schema: z.object({ ticketId: z.string(), title: z.string(), assigneeId: z.uuid() }),
    handler: async (event, ctx) => {
      if (ctx.notify === undefined) {
        throw new Error("ticket:escalate needs ctx.notify, mount the delivery feature");
      }
      await ctx.notify(TICKET_OVERDUE, {
        to: event.payload.assigneeId,
        subjectKey: overdueSubjectKey(event.payload.ticketId),
        data: { title: event.payload.title },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["Admin", "Support"] },
    systemScope: true,
  });

  r.writeHandler({
    name: "ticket:resolve",
    schema: z.object({ ticketId: z.string() }),
    handler: async (event, ctx) => {
      const withdrawn = await ctx.dispatch.writeAs(
        createSystemUser(event.user.tenantId),
        DeliveryHandlers.withdraw,
        { subjectKey: overdueSubjectKey(event.payload.ticketId) },
      );
      if (!withdrawn.isSuccess) return withdrawn;
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["Admin", "Support"] },
    systemScope: true,
  });
});
