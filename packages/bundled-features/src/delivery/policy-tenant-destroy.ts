import type {
  TenantDataHookCtx,
  TenantDestroyHookResult,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  archiveAndDeleteTenantRowsInBatches,
  archiveOutcomeToHookResult,
} from "../shared/index.ts";
import { notificationPoliciesTable } from "./tables.ts";
import { DELIVERY_FEATURE } from "./web/public-names.ts";

export const DELIVERY_TENANT_DESTROY_ARCHIVE_REASON =
  "tenant-destroy archives each team default's event-stream before the projection rows are deleted";

// Registered by tenant-lifecycle (delivery cannot require it), so a tenant without delivery must no-op.
export async function notificationPolicyTenantDestroyHook(
  ctx: TenantDataHookCtx,
): Promise<TenantDestroyHookResult> {
  // skip: delivery is optional for tenant-lifecycle, without it the table does not exist
  if (!ctx.registry.getFeature(DELIVERY_FEATURE)) return { done: true };
  return archiveOutcomeToHookResult(
    await archiveAndDeleteTenantRowsInBatches(
      ctx,
      notificationPoliciesTable,
      "notification-policy",
      DELIVERY_TENANT_DESTROY_ARCHIVE_REASON,
    ),
  );
}
