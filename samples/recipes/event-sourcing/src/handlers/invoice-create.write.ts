import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";
import { invoiceExecutor } from "../schema";

export const invoiceCreateWrite = defineWriteHandler({
  name: "invoice:create",
  schema: z.object({
    customerId: z.uuid(),
    customer: z.string(),
    amountCents: z.number().int().positive(),
  }),
  handler: async (event, ctx) =>
    invoiceExecutor.create({ ...event.payload, status: "draft" }, event.user, ctx.db),
  access: { roles: ["Admin"] },
});
