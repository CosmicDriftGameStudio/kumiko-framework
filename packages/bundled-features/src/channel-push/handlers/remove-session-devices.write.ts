import { requireSystemDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { pushDeviceExecutor, pushDeviceTable } from "../executor.ts";

export const removeSessionDevicesWrite = defineWriteHandler({
  name: "remove-session-devices",
  schema: z.object({ sessionIds: z.array(z.uuid()).min(1) }),
  access: { roles: [SYSTEM_ROLE] },
  description:
    "Deletes the push devices of the given sessions in the calling tenant; the revoke cleanup job of channel-push calls it per tenant after sessions were signed out.",
  agent: { risk: "high" },
  handler: async (event, ctx) => {
    const db = requireSystemDb(ctx, "channel-push").scopedTo(event.user.tenantId);
    const rows = await selectMany<{ id: string }>(db, pushDeviceTable, {
      tenantId: event.user.tenantId,
      sessionId: { in: event.payload.sessionIds },
    });
    for (const row of rows) {
      const result = await pushDeviceExecutor.delete({ id: row.id }, event.user, db);
      if (!result.isSuccess) return result;
    }
    return { isSuccess: true as const, data: { removed: rows.length } };
  },
});
