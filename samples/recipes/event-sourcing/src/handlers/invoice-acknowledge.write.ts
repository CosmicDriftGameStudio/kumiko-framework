import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, type EventDef, emitEvent } from "@cosmicdrift/kumiko-framework/engine";
import { failNotFound } from "@cosmicdrift/kumiko-framework/errors";
import { z } from "zod";
import { approverDirectoryTable, invoiceExecutor } from "../schema";

export function createInvoiceAcknowledgeWrite(
  acknowledged: EventDef<{ approverId: string; approverDisplayName: string }>,
) {
  return defineWriteHandler({
    name: "invoice:acknowledge",
    schema: z.object({ id: z.uuid() }),
    handler: async (event, ctx) => {
      const { id } = event.payload;
      if (!(await invoiceExecutor.detail({ id }, event.user, ctx.db))) {
        return failNotFound("showcase-invoice", id);
      }
      const approverId = event.user.id;
      const row = await fetchOne<{ displayName: string }>(ctx.db, approverDirectoryTable, {
        tenantId: event.user.tenantId,
        approverId,
      });
      await emitEvent(ctx, acknowledged, {
        aggregateId: id,
        aggregateType: "showcase-invoice",
        payload: { approverId, approverDisplayName: row?.displayName ?? `unknown:${approverId}` },
        blindAppendReason:
          "records that the signed-in user saw the invoice; no earlier event decides whether that is allowed, and a repeat is harmless",
      });
      return { isSuccess: true as const, data: { id } };
    },
    access: { roles: ["Admin"] },
  });
}
