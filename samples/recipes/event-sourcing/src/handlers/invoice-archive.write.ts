import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { failNotFound } from "@cosmicdrift/kumiko-framework/errors";
import { z } from "zod";
import { invoiceExecutor } from "../schema";

export const invoiceArchiveWrite = defineWriteHandler({
  name: "invoice:archive",
  schema: z.object({ id: z.uuid() }),
  escapeHatch: {
    reason: "Archiving an invoice stream hides it from every reader; only this handler may do it",
    grants: ["streamArchive"],
  },
  handler: async (event, ctx) => {
    const { id } = event.payload;
    if (!(await invoiceExecutor.detail({ id }, event.user, ctx.db))) {
      return failNotFound("showcase-invoice", id);
    }
    await ctx.events.archive(id, {
      aggregateType: "showcase-invoice",
      blindArchiveReason: "an archived invoice is final, whatever was appended meanwhile",
    });
    return { isSuccess: true as const, data: { id } };
  },
  access: { roles: ["Admin"] },
});
