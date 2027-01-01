// A request is keyed to itself, not to the tenant, so destroying the tenant's key leaves it readable.

import { createSystemUser, type TenantDataDestroyHook } from "@cosmicdrift/kumiko-framework/engine";
import { AUTH_JOIN_LINK_FEATURE } from "../auth-email-password/index.ts";
import { collectErasureFailure, throwIfErasureFailed } from "../shared/index.ts";
import {
  joinLinkExecutor,
  joinLinksTable,
  joinRequestExecutor,
  joinRequestsTable,
} from "./join-link.ts";

function forgetRows(
  entity: string,
  table: typeof joinRequestsTable | typeof joinLinksTable,
  executor: typeof joinRequestExecutor | typeof joinLinkExecutor,
): TenantDataDestroyHook {
  return async ({ db, registry, tenantId }) => {
    // skip: the feature is optional for tenant-lifecycle, without it the table does not exist
    if (!registry.getFeature(AUTH_JOIN_LINK_FEATURE)) return { done: true };
    const rows = await db.selectMany<{ readonly id: string }>(table, { tenantId });
    const failures: string[] = [];
    for (const { id } of rows) {
      const forgotten = await executor.forget({ id }, createSystemUser(tenantId), db);
      collectErasureFailure(forgotten, entity, id, failures);
    }
    throwIfErasureFailed(failures);
    return { done: true, processed: rows.length };
  };
}

export const joinRequestTenantDestroyHook = forgetRows(
  "join-request",
  joinRequestsTable,
  joinRequestExecutor,
);
export const joinLinkTenantDestroyHook = forgetRows("join-link", joinLinksTable, joinLinkExecutor);
