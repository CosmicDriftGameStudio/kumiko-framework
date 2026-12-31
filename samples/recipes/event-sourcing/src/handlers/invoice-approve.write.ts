import { defineWriteHandler, type EventDef, emitEvent } from "@cosmicdrift/kumiko-framework/engine";
import { failNotFound, failUnprocessable } from "@cosmicdrift/kumiko-framework/errors";
import { z } from "zod";
import { invoiceExecutor } from "../schema";

export function createInvoiceApproveWrite(
  approved: EventDef<{ amountCents: number; approvedBy: string }>,
) {
  return defineWriteHandler({
    name: "invoice:approve",
    // Amount and approver are not inputs: a caller could claim any value.
    schema: z.object({
      id: z.uuid(),
      // Optional ops metadata that the caller wants threaded into the
      // event for later filtering/auditing without bloating the payload.
      geoRegion: z.string().optional(),
      abTestBucket: z.string().optional(),
    }),
    handler: async (event, ctx) => {
      const { id, geoRegion, abTestBucket } = event.payload;
      const invoice = await invoiceExecutor.detail({ id }, event.user, ctx.db); // finds only your tenant's rows
      if (!invoice) return failNotFound("showcase-invoice", id);
      const history = await ctx.events.fetchForWriting({
        aggregateId: id,
        aggregateType: "showcase-invoice",
      });
      if (history.hasEvent(approved.name)) return failUnprocessable("already_approved", { id });
      const headers: Record<string, string> = {};
      if (geoRegion) headers["geoRegion"] = geoRegion;
      if (abTestBucket) headers["abTestBucket"] = abTestBucket;
      await emitEvent(ctx, approved, {
        aggregateId: id,
        aggregateType: "showcase-invoice",
        payload: { amountCents: Number(invoice["amountCents"]), approvedBy: event.user.id },
        expectedVersion: history.version, // fails if someone else wrote meanwhile
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      });
      return { isSuccess: true as const, data: { id } };
    },
    access: { roles: ["Admin"] },
  });
}
