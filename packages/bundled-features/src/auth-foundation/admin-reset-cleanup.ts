import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { createSystemUser, type Registry } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, type WriteFailure } from "@cosmicdrift/kumiko-framework/errors";

// Credentials that belong to the person across all tenants (passkeys) survive a tenant admin's
// second-factor reset unless the provider removes them: a passkey on the lost device would still
// sign in without password and second factor. Distinct from accountClaimCleanup, which also
// clears per-tenant factors of every tenant; an admin may only touch their own tenant's factors.
// A provider therefore decides itself whether the credentials are removable for the acting tenant
// (the person belongs to no other tenant), so no caller can skip that check.
// A tenant handler's transaction cannot see system-tenant rows, so a provider names two
// r.systemScope() handlers (system-only access) instead of handing out a database runner.
export const EXT_ADMIN_RESET_CLEANUP = "adminResetCleanup" as const;

export type AdminResetCleanup = {
  // Query handler `{ userId, actingTenantId }` -> `{ count: number, removable: boolean }`.
  readonly countQn: string;
  // Write handler `{ userId, actingTenantId }` -> `{ removed: number }`: when removable, revokes the
  // person's credentials in every tenant, then removes them; otherwise changes nothing and returns 0.
  readonly removeQn: string;
};

export type AdminResetDispatch = Pick<HandlerContext["dispatch"], "queryAs" | "writeAs">;

export function isAdminResetCleanup(o: unknown): o is AdminResetCleanup {
  return (
    typeof o === "object" &&
    o !== null &&
    "countQn" in o &&
    typeof o.countQn === "string" &&
    "removeQn" in o &&
    typeof o.removeQn === "string"
  );
}

function adminResetCleanups(registry: Pick<Registry, "getExtensionUsages">): AdminResetCleanup[] {
  return registry.getExtensionUsages(EXT_ADMIN_RESET_CLEANUP).map((usage) => {
    if (!isAdminResetCleanup(usage.options)) {
      throw new Error(
        `adminResetCleanup usage "${usage.entityName}" of feature "${usage.featureName ?? "unknown"}" has no countQn/removeQn`,
      );
    }
    return usage.options;
  });
}

function countResultOf(result: unknown, qn: string): { count: number; removable: boolean } {
  if (
    typeof result === "object" &&
    result !== null &&
    "count" in result &&
    typeof result.count === "number" &&
    "removable" in result &&
    typeof result.removable === "boolean"
  ) {
    return { count: result.count, removable: result.removable };
  }
  throw new InternalError({
    message: `${qn} did not return { count: number, removable: boolean }`,
  });
}

export type AdminResetCredentialCount = {
  // Credentials the reset removes.
  readonly removable: number;
  // Credentials that exist but stay, because the person belongs to other tenants too.
  readonly kept: number;
};

export async function countAdminResetCredentials(
  registry: Pick<Registry, "getExtensionUsages">,
  dispatch: AdminResetDispatch,
  actingTenantId: string,
  userId: string,
): Promise<AdminResetCredentialCount> {
  let removable = 0;
  let kept = 0;
  for (const cleanup of adminResetCleanups(registry)) {
    const result = await dispatch.queryAs(createSystemUser(actingTenantId), cleanup.countQn, {
      userId,
      actingTenantId,
    });
    const counted = countResultOf(result, cleanup.countQn);
    if (counted.removable) removable += counted.count;
    else kept += counted.count;
  }
  return { removable, kept };
}

function removedCountOf(data: unknown, qn: string): number {
  if (
    typeof data === "object" &&
    data !== null &&
    "removed" in data &&
    typeof data.removed === "number"
  ) {
    return data.removed;
  }
  throw new InternalError({ message: `${qn} did not return { removed: number }` });
}

// `removed` is what the providers report as actually deleted: the count taken earlier can be stale
// when the person joined another tenant in between, and then a provider removes nothing.
export async function removeAdminResetCredentials(
  registry: Pick<Registry, "getExtensionUsages">,
  dispatch: AdminResetDispatch,
  actingTenantId: string,
  userId: string,
): Promise<WriteFailure | { readonly removed: number }> {
  let removed = 0;
  for (const cleanup of adminResetCleanups(registry)) {
    const result = await dispatch.writeAs(createSystemUser(actingTenantId), cleanup.removeQn, {
      userId,
      actingTenantId,
    });
    if (!result.isSuccess) return result;
    removed += removedCountOf(result.data, cleanup.removeQn);
  }
  return { removed };
}

declare module "@cosmicdrift/kumiko-framework/engine" {
  interface KumikoExtensionOptionsMap {
    [EXT_ADMIN_RESET_CLEANUP]: AdminResetCleanup;
  }
}
