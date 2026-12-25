import {
  scopeTenantDbToTenant,
  type TenantDb,
  type UncheckedSystemDb,
} from "@cosmicdrift/kumiko-framework/db";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";

const NO_OUTSIDE_TRANSACTION_SOURCE_MESSAGE_PREFIX =
  "systemScope() outsideTransaction check failed: no outside-transaction database";

// ctx.systemDb reads unfiltered across tenants; narrowed to one tenant, reads see only that
// tenant plus system rows and writes are pinned to it.
export function transactionDbForTenant(
  systemDb: UncheckedSystemDb,
  tenantId: string,
  reason: string,
): TenantDb {
  return scopeTenantDbToTenant(systemDb.acknowledgeCrossTenant(reason), tenantId);
}

// For writes that must survive a rollback of the caller's transaction. Jobs run without a
// surrounding transaction and carry no outside-transaction source: undefined there.
export function outsideTransactionDbForTenant(
  systemDb: UncheckedSystemDb,
  tenantId: string,
  reason: string,
): TenantDb | undefined {
  let handle: TenantDb;
  try {
    handle = systemDb.outsideTransaction.acknowledgeCrossTenant(reason);
  } catch (err) {
    // The framework exposes no non-throwing availability check for the outside-tx source.
    if (
      err instanceof InternalError &&
      err.message.startsWith(NO_OUTSIDE_TRANSACTION_SOURCE_MESSAGE_PREFIX)
    ) {
      return undefined;
    }
    throw err;
  }
  return scopeTenantDbToTenant(handle, tenantId);
}
