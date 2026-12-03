// EXT_USER_DATA + EXT_TENANT_DATA hooks for the ledger entities (GDPR Art. 20 export / Art. 17
// erasure / tenant destroy). Ledger rows carry no owner column, so they are tenant data: exported
// tenant-wide, erased only with a single-user tenant, and purged when the tenant is destroyed.

import type { EntityTableMeta } from "@cosmicdrift/kumiko-framework/db";
import {
  type AccessRule,
  hasAccess,
  type TenantDataHookCtx,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { tenantScopedDelete } from "../shared/tenant-scoped-user-data-delete.ts";
import { tenantMembershipsTable } from "../tenant/index.ts";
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

// The export runs for any member; tenant-wide ledger rows only go to a member the ledger access rule
// admits. The per-tenant feature toggle is not readable from UserDataHookCtx.
function tenantExportHook(
  table: EntityTableMeta,
  entity: string,
  access: AccessRule,
): UserDataExportHook {
  return async (ctx) => {
    const membership = await ctx.db.fetchOne<{ roles: string }>(tenantMembershipsTable, {
      userId: ctx.userId,
      tenantId: ctx.tenantId,
    });
    if (!membership || !hasAccess({ roles: parseRoles(membership.roles) }, access)) return null;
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

export function createLedgerExportHooks(access: AccessRule) {
  return {
    account: tenantExportHook(accountTable, "account", access),
    transaction: tenantExportHook(transactionTable, "transaction", access),
    schedule: tenantExportHook(scheduleTable, "schedule", access),
  };
}

export const accountDeleteHook = tenantScopedDelete(accountTable, accountExecutor);
export const transactionDeleteHook = tenantScopedDelete(transactionTable, transactionExecutor);
export const scheduleDeleteHook = tenantScopedDelete(scheduleTable, scheduleExecutor);

export const accountTenantDestroyHook = tenantDestroyHook(accountTable, "account");
export const transactionTenantDestroyHook = tenantDestroyHook(transactionTable, "transaction");
export const scheduleTenantDestroyHook = tenantDestroyHook(scheduleTable, "schedule");
