import { deleteMany, type WritableTable } from "@cosmicdrift/kumiko-framework/db";
import type { TenantDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";

// The owning feature is optional for tenant-lifecycle; without it the table does not exist.
export async function deleteTenantRowsIfFeatureMounted(
  ctx: TenantDataHookCtx,
  featureName: string,
  table: WritableTable,
): Promise<void> {
  if (!ctx.registry.getFeature(featureName)) return;
  await deleteMany(ctx.db, table, { tenantId: ctx.tenantId });
}
