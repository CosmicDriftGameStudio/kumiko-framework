import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";
import { writeAccess } from "../constants.ts";
import { transitionTicket } from "../lib/transition-ticket.ts";

const ticketPurgeActionSchema = z.object({ id: z.uuid(), version: z.number() });
// `risk: "high"` is not just a label: `write:approve-always` refuses to
// create an `always` rule for it, so purging can never become unattended.
export const ticketPurgeHandler = defineWriteHandler({
  name: "ticket:purge",
  schema: ticketPurgeActionSchema,
  handler: async (event, ctx) =>
    transitionTicket(event.payload, "purged", ["open", "closed"], event.user, ctx.db),
  access: writeAccess,
  description: "Mark a support ticket as purged by id.",
  agent: { risk: "high" },
});
