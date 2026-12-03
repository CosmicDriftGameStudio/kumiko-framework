// EXT_USER_DATA + EXT_TENANT_DATA hooks for the ledger entities (GDPR Art. 20 export / Art. 17
// erasure / tenant destroy). Ledger rows carry no owner column, so they are tenant data: exported
// tenant-wide, erased only with a single-user tenant, and purged when the tenant is destroyed.

import type { EntityTableMeta } from "@cosmicdrift/kumiko-framework/db";
import type { TenantDataHookCtx, UserDataExportHook } from "@cosmicdrift/kumiko-framework/engine";
import { tenantScopedDelete } from "../shared/tenant-scoped-user-data-delete.ts";
import { archiveAndDeleteTenantRows } from "../tenant-lifecycle/archive-and-delete-tenant-rows.ts";
import {
  accountExecutor,
  accountTable,
  scheduleExecutor,
  scheduleTable,
  transactionExecutor,
  transactionTable,
} from "./executor.ts";
import { LEDGER_FEATURE_NAME } from "./web/constants.ts";

export const LEDGER_TENANT_DESTROY_ARCHIVE_REASON =
  "tenant-destroy archives each ledger entity's event-streams before the projection rows are deleted";

function tenantExportHook(table: EntityTableMeta, entity: string): UserDataExportHook {
  return async (ctx) => {
    const rows = await ctx.db.selectMany(table, { tenantId: ctx.tenantId });
    if (rows.length === 0) return null;
    return { entity, rows };
  };
}

function tenantDestroyHook(table: EntityTableMeta, entity: string) {
  return async (ctx: TenantDataHookCtx): Promise<void> => {
    // skip: ledger is optional for tenant-lifecycle, without it the tables do not exist
    if (!ctx.registry.getFeature(LEDGER_FEATURE_NAME)) return;
    await archiveAndDeleteTenantRows(ctx, table, entity, LEDGER_TENANT_DESTROY_ARCHIVE_REASON);
  };
}

export const accountExportHook = tenantExportHook(accountTable, "account");
export const transactionExportHook = tenantExportHook(transactionTable, "transaction");
export const scheduleExportHook = tenantExportHook(scheduleTable, "schedule");

export const accountDeleteHook = tenantScopedDelete(accountTable, accountExecutor);
export const transactionDeleteHook = tenantScopedDelete(transactionTable, transactionExecutor);
export const scheduleDeleteHook = tenantScopedDelete(scheduleTable, scheduleExecutor);

export const accountTenantDestroyHook = tenantDestroyHook(accountTable, "account");
export const transactionTenantDestroyHook = tenantDestroyHook(transactionTable, "transaction");
export const scheduleTenantDestroyHook = tenantDestroyHook(scheduleTable, "schedule");
