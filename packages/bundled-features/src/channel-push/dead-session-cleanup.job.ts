import {
  createSystemUser,
  type JobHandlerFn,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { liveSessionIds } from "../sessions/index.ts";
import { acknowledgedSystemDb } from "../shared/index.ts";
import { PushDeviceHandlers } from "./constants.ts";
import { pushDeviceTable } from "./executor.ts";

const CROSS_TENANT_REASON =
  "devices of expired or deleted sessions get no revoke event; the sweep reads every tenant's devices and their sessions (unique ids) in one pass, then removes per tenant";

type DeviceSession = { tenantId: TenantId; sessionId: string };

// Expiry and the sessions' own 30-day row cleanup never announce anything, so their devices would
// stay for good; this sweep catches them.
// ponytail: reads all devices in one pass, chunk by tenant or id range once device counts grow.
export const removeDeadSessionDevicesJob: JobHandlerFn = async (_payload, ctx) => {
  const db = acknowledgedSystemDb(ctx, "channel-push", CROSS_TENANT_REASON);
  const devices = await db.selectMany<DeviceSession>(pushDeviceTable, {});
  const live = await liveSessionIds(db, [...new Set(devices.map((device) => device.sessionId))]);

  const deadSessionIdsByTenant = new Map<TenantId, Set<string>>();
  for (const { tenantId, sessionId } of devices) {
    if (live.has(sessionId)) continue;
    const dead = deadSessionIdsByTenant.get(tenantId) ?? new Set<string>();
    dead.add(sessionId);
    deadSessionIdsByTenant.set(tenantId, dead);
  }

  for (const [tenantId, sessionIds] of deadSessionIdsByTenant) {
    const result = await ctx.dispatch.writeAs(
      createSystemUser(tenantId),
      PushDeviceHandlers.removeSessionDevices,
      { sessionIds: [...sessionIds] },
    );
    if (!result.isSuccess) {
      throw new Error(
        `channel-push: removing devices of dead sessions failed: ${JSON.stringify(result.error)}`,
      );
    }
  }
};
