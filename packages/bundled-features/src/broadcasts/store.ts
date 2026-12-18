import {
  createEventStoreExecutor,
  fetchOne,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import type { SystemScopeHandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { listActiveSystemAdminIds } from "../user/index.ts";
import { isOwnText } from "./rules.ts";
import { type BroadcastRow, broadcastEntity, broadcastsTable } from "./tables.ts";

export const broadcastExecutor = createEventStoreExecutor(broadcastsTable, broadcastEntity, {
  entityName: "broadcast",
});

export const BROADCAST_CROSS_TENANT_REASON =
  "broadcasts are platform-wide rows of the system tenant; the operator writes them and the recipients are read across all tenants";

// One db handle for the platform rows and the cross-tenant reads; only SystemAdmin handlers get here.
export function broadcastDb(ctx: Pick<SystemScopeHandlerContext, "systemDb">): TenantDb {
  return ctx.systemDb.acknowledgeCrossTenant(BROADCAST_CROSS_TENANT_REASON);
}

export function loadBroadcast(db: TenantDb, id: string): Promise<BroadcastRow | undefined> {
  return fetchOne<BroadcastRow>(db, broadcastsTable, { id });
}

// Active operators who could approve this text: not its author, not whoever last changed it, not the submitter.
export async function listApproverIds(
  db: TenantDb,
  row: Pick<BroadcastRow, "writtenByUserId" | "lastChangedByUserId">,
  submitterId: string,
): Promise<string[]> {
  const admins = await listActiveSystemAdminIds(db);
  return admins.filter(
    (id) =>
      !isOwnText(
        {
          writtenByUserId: row.writtenByUserId,
          lastChangedByUserId: row.lastChangedByUserId,
          submittedByUserId: submitterId,
        },
        id,
      ),
  );
}
