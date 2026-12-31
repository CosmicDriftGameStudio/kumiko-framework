import { defineWriteHandler, type EventDef, emitEvent } from "@cosmicdrift/kumiko-framework/engine";
import { failNotFound, failUnprocessable } from "@cosmicdrift/kumiko-framework/errors";
import { z } from "zod";
import { invoiceExecutor } from "../schema";

export function createInvoicePayWrite(
  paid: EventDef<{ amountCents: number }>,
  approvedEventName: string,
) {
  return defineWriteHandler({
    name: "invoice:pay",
    schema: z.object({ id: z.uuid() }),
    handler: async (event, ctx) => {
      const { id } = event.payload;
      const invoice = await invoiceExecutor.detail({ id }, event.user, ctx.db);
      if (!invoice) return failNotFound("showcase-invoice", id);
      const history = await ctx.events.fetchForWriting({
        aggregateId: id,
        aggregateType: "showcase-invoice",
      });
      if (!history.hasEvent(approvedEventName) || history.hasEvent(paid.name)) {
        return failUnprocessable("not_payable", { id });
      }
      await emitEvent(ctx, paid, {
        aggregateId: id,
        aggregateType: "showcase-invoice",
        payload: { amountCents: Number(invoice["amountCents"]) },
        expectedVersion: history.version,
      });
      return { isSuccess: true as const, data: { id } };
    },
    access: { roles: ["Admin"] },
    // Per-user cap: a single admin shouldn't fire more than 5 pay
    // operations per minute. Real production caps would be per
    // tenant + handler ("tenant+handler") to keep one admin from
    // monopolising the tenant's quota — kept simple here for the
    // sample. Demonstrates the fourth dispatcher gate (rate-limit
    // → access → validation → handler).
    rateLimit: { per: "user", limit: 5, windowSeconds: 60 },
  });
}
