import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { failNotFound, failUnprocessable } from "@cosmicdrift/kumiko-framework/errors";
import { z } from "zod";
import { TICKET_REPLY_MAIL_TYPE, writeAccess } from "../constants.ts";
import { ticketTable } from "../entities.ts";

// The recipient is read from the stored ticket, never from the model's input, and
// `effect: "outbound"` puts every send in front of a person.
export const ticketReplyActionSchema = z.object({
  id: z.uuid(),
  message: z.string().min(1).max(1000),
  locale: z.enum(["en", "de"]).default("en"),
});

export const ticketReplyHandler = defineWriteHandler({
  name: "ticket:reply",
  schema: ticketReplyActionSchema,
  handler: async (event, ctx) => {
    const [ticket] = await ctx.db.selectMany(ticketTable, { id: event.payload.id }, { limit: 1 });
    if (!ticket) return failNotFound("ticket", event.payload.id);
    const customerEmail = ticket["customerEmail"];
    if (typeof customerEmail !== "string" || customerEmail === "") {
      return failUnprocessable("ticket_has_no_customer_email", { ticketId: event.payload.id });
    }
    if (ctx.notify === undefined) throw new Error("ticket:reply needs the delivery feature");
    await ctx.notify(TICKET_REPLY_MAIL_TYPE, {
      route: { email: customerEmail },
      data: {
        title: String(ticket["subject"]),
        number: String(ticket["number"]),
        status: String(ticket["status"]),
        message: event.payload.message,
      },
      locale: event.payload.locale,
      immediate: true,
    });
    return { isSuccess: true, data: { kind: "replied" } };
  },
  access: writeAccess,
  description:
    "Send the customer an email about a support ticket: pass the ticket id and the message. It goes to the address stored on the ticket.",
  agent: { risk: "mid", effect: "outbound" },
});
