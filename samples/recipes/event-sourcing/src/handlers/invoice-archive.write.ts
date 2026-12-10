import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

export const invoiceArchiveWrite = defineWriteHandler({
  name: "invoice:archive",
  schema: z.object({ id: z.uuid() }),
  escapeHatch: {
    reason: "Archiving an invoice stream hides it from every reader; only this handler may do it",
    grants: ["streamArchive"],
  },
  handler: async (event, ctx) => {
    await ctx.events.archive(event.payload.id, {
      aggregateType: "showcase-invoice",
      blindArchiveReason: "an archived invoice is final, whatever was appended meanwhile",
    });
    return { isSuccess: true as const, data: { id: event.payload.id } };
  },
  access: { roles: ["Admin"] },
});
