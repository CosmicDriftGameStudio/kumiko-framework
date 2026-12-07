import {
  createSystemUser,
  type JobHandlerFn,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { sessionRevokedSchema } from "../sessions/index.ts";
import { acknowledgedSystemDb } from "../shared/index.ts";
import { PushDeviceHandlers } from "./constants.ts";
import { pushDeviceTable } from "./executor.ts";

const CROSS_TENANT_REASON =
  "a revoked session is announced on the system stream without its tenant; its push device lives in the session's tenant";

export const removeRevokedSessionDevicesJob: JobHandlerFn = async (payload, ctx) => {
  const revoked = sessionRevokedSchema.safeParse(payload);
  // skip: the trigger event carries no usable session list
  if (!revoked.success) return;

  const db = acknowledgedSystemDb(ctx, "channel-push", CROSS_TENANT_REASON);
  const rows = await db.selectMany<{ tenantId: TenantId }>(pushDeviceTable, {
    sessionId: { in: revoked.data.sessionIds },
  });
  const tenantIds = [...new Set(rows.map((row) => row.tenantId))];
  for (const tenantId of tenantIds) {
    const result = await ctx.dispatch.writeAs(
      createSystemUser(tenantId),
      PushDeviceHandlers.removeSessionDevices,
      { sessionIds: revoked.data.sessionIds },
    );
    if (!result.isSuccess) {
      throw new Error(
        `channel-push: removing devices of revoked sessions failed: ${JSON.stringify(result.error)}`,
      );
    }
  }
};
