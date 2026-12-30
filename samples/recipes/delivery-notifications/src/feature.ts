// Delivery Notifications Sample
//
// A support ticket is created and its assignee is notified via inApp, email
// and push. The mail is a stored template: `r.notification` declares the
// variables, the default text and the subject, the boot seed writes the text
// into the template store, and a tenant can override it there.
//
// The feature code only declares WHAT to notify. HOW is handled by Delivery.

import { buildEntityTable, createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  QnTypes,
  qn,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

// --- Entity ---

export const ticketEntity = createEntity({
  name: "ticket",
  table: "read_sample_delivery_tickets",
  fields: {
    title: createTextField({
      personal: false,
      reason: "is_business_data",
      required: true,
      maxLength: 200,
    }),
    description: createTextField({ personal: false, reason: "is_business_data", maxLength: 2000 }),
    assigneeId: createTextField({ personal: "ref" }),
    priority: createTextField({ personal: false, reason: "is_business_data", required: true }), // "low" | "normal" | "critical"
    status: createTextField({ personal: false, reason: "is_business_data", required: true }),
  },
});

export const ticketTable = buildEntityTable(ticketEntity);

function ticketExecutor() {
  return createEventStoreExecutor(ticketTable, ticketEntity, { entityName: "ticket" });
}

// --- Feature ---

export const TICKET_ASSIGNED = qn("support", QnTypes.notify, "ticket-assigned");
export const ACCESS_REVOKED = qn("support", QnTypes.notify, "access-revoked");

export const supportFeature = defineFeature("support", (r) => {
  r.requires({ features: ["delivery"] });

  r.entity(ticketEntity);

  // The settings screen shows these texts for every catalog category; boot fails without them.
  r.translations({
    keys: {
      "support.ticketAssigned.title": { en: "New ticket: {title}", de: "Neues Ticket: {title}" },
      "support.ticketAssigned.body": {
        en: "A ticket was assigned to you.",
        de: "Dir wurde ein Ticket zugewiesen.",
      },
      "delivery.category.tickets.label": { en: "Tickets" },
      "delivery.category.tickets.hint": { en: "Notices about tickets assigned to you." },
      "delivery.category.account-security.label": { en: "Account security" },
      "delivery.category.account-security.hint": {
        en: "Warnings about changes to your account access.",
      },
    },
  });

  r.notification({
    name: "ticket-assigned",
    variables: {
      ticketId: templateVariable.text({ required: true }),
      title: templateVariable.text({ required: true }),
      description: templateVariable.text({ required: true }),
      priority: templateVariable.text({ required: true }),
      url: templateVariable.link({ required: true }),
    },
    template: {
      en: {
        body: '<h1>New ticket: <span data-variable="title"></span></h1><p><span data-variable="description"></span></p><p>Priority: <span data-variable="priority"></span></p><p><a data-button href="{{url}}">Open ticket</a></p>',
      },
    },
    meta: { en: { subject: "Support ticket #{{ticketId}} ({{priority}})" } },
    // A notice: the in-app entry stays, a person can switch email and push off, and a message
    // not delivered within a week is dropped.
    catalog: {
      kind: "notice",
      category: "tickets",
      channels: { inApp: "on", email: "on", push: "on" },
      timeToLiveMinutes: 7 * 24 * 60,
    },
    // inApp and push build their own short text; email renders the stored
    // template with the notify data as variables. A catalog notification that allows push needs
    // templates.push, and the text shows on the lock screen: no names, amounts or bank data.
    templates: {
      // #region recipient-language
      inApp: (data, { t }) => ({
        title: t("support.ticketAssigned.title", { title: data["title"] }),
        body: (data["description"] as string) || t("support.ticketAssigned.body"),
      }),
      // #endregion recipient-language
      push: () => ({
        title: "New ticket",
        body: "A ticket was assigned to you.",
      }),
    },
  });

  // A security message: only email, always sent, no opt-out and no unsubscribe link, whatever
  // priority the caller passes.
  r.notification({
    name: "access-revoked",
    variables: { url: templateVariable.link({ required: true }) },
    template: {
      en: {
        body: '<h1>Your support access was removed</h1><p><a data-button href="{{url}}">Review your account</a></p>',
      },
    },
    meta: { en: { subject: "Your support access was removed" } },
    catalog: {
      kind: "security",
      category: "account-security",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
    },
  });

  r.writeHandler({
    name: "ticket:create",
    schema: z.object({
      title: z.string().min(1),
      description: z.string().optional(),
      assigneeId: z.uuid().optional(),
      priority: z.enum(["low", "normal", "critical"]),
      status: z.string().default("open"),
    }),
    handler: async (event, ctx) => {
      const created = await ticketExecutor().create(event.payload, event.user, ctx.db);
      const assigneeId = event.payload.assigneeId;
      // No assignee, no notification.
      if (!created.isSuccess || assigneeId === undefined) return created;
      if (ctx.notify === undefined) {
        throw new Error("ticket:create needs ctx.notify, mount the delivery feature");
      }
      const ticketId = created.data.id;
      await ctx.notify(TICKET_ASSIGNED, {
        to: assigneeId,
        // Known key per ticket: dedups a replayed handler and lets an admin screen ask
        // channel-in-app:query:read-state-by-keys whether the assignee has seen it.
        idempotencyKey: `ticket-assigned:${ticketId}`,
        data: {
          ticketId,
          title: event.payload.title,
          description: event.payload.description ?? "",
          priority: event.payload.priority,
          url: `https://app.example.com/support/tickets/${ticketId}`,
        },
      });
      return created;
    },
    access: { roles: ["Admin", "Support"] },
  });
});
