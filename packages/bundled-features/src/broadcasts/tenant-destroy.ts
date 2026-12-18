import { deleteMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantDataDestroyHook } from "@cosmicdrift/kumiko-framework/engine";
import { BROADCASTS_FEATURE } from "./constants.ts";
import { broadcastRecipientsTable } from "./tables.ts";

// Registered by tenant-lifecycle (broadcasts cannot require it), so a tenant without broadcasts must no-op.
export const broadcastTenantDestroyHook: TenantDataDestroyHook = async (ctx) => {
  // skip: broadcasts is optional for tenant-lifecycle, without it the table does not exist
  if (!ctx.registry.getFeature(BROADCASTS_FEATURE)) return { done: true };
  await deleteMany(ctx.db, broadcastRecipientsTable, { tenantId: ctx.tenantId });
  return { done: true };
};
