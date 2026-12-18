import { deleteMany } from "@cosmicdrift/kumiko-framework/db";
import type {
  TenantDataHookCtx,
  TenantDestroyHookResult,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  archiveAndDeleteTenantRowsInBatches,
  archiveOutcomeToHookResult,
} from "../shared/index.ts";
import {
  deliveryAbsencesTable,
  deliveryCollectedItemsTable,
  deliveryProofsTable,
  deliveryWithdrawalsTable,
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
} from "./tables.ts";
import { DELIVERY_FEATURE } from "./web/public-names.ts";

export const DELIVERY_TENANT_DESTROY_ARCHIVE_REASON =
  "tenant-destroy archives each team default's, absence's, address block's, address opt-out's and withdrawal's event-stream before the projection rows are deleted";

const TENANT_ROWS = [
  { table: notificationPoliciesTable, aggregateType: "notification-policy" },
  { table: notificationAddressBlocksTable, aggregateType: "notification-address-block" },
  { table: notificationAddressOptOutsTable, aggregateType: "notification-address-opt-out" },
  { table: deliveryWithdrawalsTable, aggregateType: "delivery-withdrawal" },
  { table: deliveryAbsencesTable, aggregateType: "delivery-absence" },
] as const;

// Registered by tenant-lifecycle (delivery cannot require it), so a tenant without delivery must no-op.
export async function notificationPolicyTenantDestroyHook(
  ctx: TenantDataHookCtx,
): Promise<TenantDestroyHookResult> {
  // skip: delivery is optional for tenant-lifecycle, without it the table does not exist
  if (!ctx.registry.getFeature(DELIVERY_FEATURE)) return { done: true };
  // Waiting items and proofs have no event stream, a direct delete is rebuild-safe.
  await deleteMany(ctx.db, deliveryCollectedItemsTable, { tenantId: ctx.tenantId });
  await deleteMany(ctx.db, deliveryProofsTable, { tenantId: ctx.tenantId });
  const ids: string[] = [];
  for (const { table, aggregateType } of TENANT_ROWS) {
    const outcome = await archiveAndDeleteTenantRowsInBatches(
      ctx,
      table,
      aggregateType,
      DELIVERY_TENANT_DESTROY_ARCHIVE_REASON,
    );
    ids.push(...outcome.ids);
    // Resume next tick before touching the next table, so one deadline covers one table at a time.
    if (!outcome.done) return archiveOutcomeToHookResult({ ids, done: false });
  }
  return archiveOutcomeToHookResult({ ids, done: true });
}
