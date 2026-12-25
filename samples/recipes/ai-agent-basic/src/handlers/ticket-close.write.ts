import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";
import { writeAccess } from "../constants.ts";
import { transitionTicket } from "../lib/transition-ticket.ts";

// `version` is required and stays in the tool's input schema: the model passes the version
// of its last read, so a write on a stale read fails with version_conflict.
const ticketCloseActionSchema = z.object({
  id: z.uuid(),
  version: z.number(),
  status: z.literal("closed").default("closed"),
});
export const ticketCloseHandler = defineWriteHandler({
  name: "ticket:close",
  schema: ticketCloseActionSchema,
  handler: async (event, ctx) =>
    transitionTicket(event.payload, "closed", ["open"], event.user, ctx.db),
  access: writeAccess,
  description: "Close a support ticket by id once the customer issue is resolved.",
  agent: { risk: "mid" },
});
