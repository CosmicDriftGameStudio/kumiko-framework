import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  defineWriteHandler,
  parseTenantId,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { activeMemberTenantIds, tenantMembershipsTable } from "../../tenant/index.ts";
import { BroadcastHandlers } from "../constants.ts";

import { operatorNoticeSchema } from "./notify-tenant-operators.write.ts";
import { hidden } from "./shared.ts";

// The inbox an operator reads is the one of a tenant they sign in to: their oldest active membership.
// Only an operator without one reads the system tenant.
async function homeTenantOf(db: TenantDb, userId: string): Promise<TenantId> {
  const active = await activeMemberTenantIds(db, userId);
  const memberships = await selectMany<{ tenantId: string; insertedAt: Temporal.Instant }>(
    db,
    tenantMembershipsTable,
    { userId },
  );
  const [oldest] = memberships
    .filter(({ tenantId }) => tenantId !== SYSTEM_TENANT_ID && active.has(tenantId))
    .sort(
      (a, b) =>
        Temporal.Instant.compare(a.insertedAt, b.insertedAt) ||
        a.tenantId.localeCompare(b.tenantId),
    );
  return (oldest && parseTenantId(oldest.tenantId)) ?? SYSTEM_TENANT_ID;
}

export const notifyOperatorsWrite = defineWriteHandler({
  name: "notify-operators",
  schema: operatorNoticeSchema,
  access: { roles: access.system },
  agent: hidden,
  description: "Tells operators that a broadcast waits for their approval or was rejected.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = ctx.systemDb.acknowledgeCrossTenant(
      "reads the notified operators' memberships to file each notice in the tenant they sign in to",
    );
    const usersByTenant = new Map<TenantId, string[]>();
    for (const userId of event.payload.to) {
      const tenantId = await homeTenantOf(db, userId);
      usersByTenant.set(tenantId, [...(usersByTenant.get(tenantId) ?? []), userId]);
    }
    for (const [tenantId, to] of usersByTenant) {
      const notified = await ctx.dispatch.writeAs(
        createSystemUser(tenantId),
        BroadcastHandlers.notifyTenantOperators,
        { ...event.payload, to },
      );
      if (!notified.isSuccess) return notified;
    }
    return { isSuccess: true, data: { id: event.payload.broadcastId } };
  },
});
