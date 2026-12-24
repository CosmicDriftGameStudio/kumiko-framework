import { buildEntityTable, createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";

export const ASSIGNED = "tickets:notify:ticket-assigned";
export const CREATED = "tickets:notify:ticket-created-admin";

const reference = { personal: false, reason: "technical_reference" } as const;
const ticketEntity = createEntity({
  name: "ticket",
  fields: {
    title: createTextField({ required: true, ...reference }),
    assigneeId: createTextField({ personal: false, reason: "pseudonymous_fk" }),
  },
});
const tickets = createEventStoreExecutor(buildEntityTable(ticketEntity), ticketEntity, {
  entityName: "ticket",
});
const text = templateVariable.text({ required: true });

/** Notifies the assignee, if there is one, and `adminId()` about every new ticket. */
export const createTicketFeature = (adminId: () => string) =>
  defineFeature("tickets", (r) => {
    r.requires({ features: ["delivery"] });
    r.entity(ticketEntity);
    const created = r.writeHandler({
      name: "ticket:create",
      schema: z.object({ title: z.string(), assigneeId: z.uuid().optional() }),
      handler: async (event, ctx) => tickets.create(event.payload, event.user, ctx.db),
      access: { roles: ["Member"] },
    });
    r.notification({
      name: "ticket-assigned",
      trigger: { on: created },
      recipient: (result) => (result.data["assigneeId"] as string | undefined) ?? null,
      // The data is validated against the template variables, so it carries exactly those; inApp maps
      // them to its own title and body.
      data: (result) => ({
        header: "Neues Ticket",
        text: `Ticket "${result.data["title"]}" wurde dir zugewiesen`,
        ticketId: String(result.id),
        url: `https://app.test/tickets/${result.id}`,
        footer: "Kumiko Notifications",
      }),
      variables: {
        header: text,
        text,
        ticketId: text,
        url: templateVariable.link({ required: true }),
        footer: text,
      },
      template: {
        en: {
          body:
            '<h1><span data-variable="header"></span></h1><p><span data-variable="text"></span></p>' +
            '<p><a data-button href="{{url}}">Ticket oeffnen</a></p>' +
            '<p><span data-variable="footer"></span></p>',
        },
      },
      meta: { en: { subject: "Ticket #{{ticketId}} zugewiesen" } },
      templates: { inApp: (data) => ({ title: data["header"], body: data["text"] }) },
    });
    r.notification({
      name: "ticketCreatedAdmin",
      trigger: { on: created },
      recipient: adminId,
      data: (result) => ({
        title: "Ticket erstellt",
        body: `Neues Ticket: ${result.data["title"]}`,
        ticketId: result.id,
      }),
    });
  });
