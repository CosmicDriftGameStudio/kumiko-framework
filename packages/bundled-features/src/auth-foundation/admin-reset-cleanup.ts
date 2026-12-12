import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { createSystemUser, type Registry } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, type WriteFailure } from "@cosmicdrift/kumiko-framework/errors";

// Credentials that belong to the person across all tenants (passkeys) survive a tenant admin's
// second-factor reset unless the provider removes them: a passkey on the lost device would still
// sign in without password and second factor. Distinct from accountClaimCleanup, which also
// clears per-tenant factors of every tenant; an admin may only touch their own tenant's factors.
// A tenant handler's transaction cannot see system-tenant rows, so a provider names two
// r.systemScope() handlers (system-only access) instead of handing out a database runner.
export const EXT_ADMIN_RESET_CLEANUP = "adminResetCleanup" as const;

export type AdminResetCleanup = {
  // Query handler `{ userId }` -> `{ count: number }`.
  readonly countQn: string;
  // Write handler `{ userId }`: revokes the person's credentials in every tenant, then removes them.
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

function countOf(result: unknown, qn: string): number {
  if (
    typeof result === "object" &&
    result !== null &&
    "count" in result &&
    typeof result.count === "number"
  ) {
    return result.count;
  }
  throw new InternalError({ message: `${qn} did not return { count: number }` });
}

export async function countGlobalCredentialsBeforeAdminReset(
  registry: Pick<Registry, "getExtensionUsages">,
  dispatch: AdminResetDispatch,
  tenantId: string,
  userId: string,
): Promise<number> {
  let total = 0;
  for (const cleanup of adminResetCleanups(registry)) {
    const result = await dispatch.queryAs(createSystemUser(tenantId), cleanup.countQn, { userId });
    total += countOf(result, cleanup.countQn);
  }
  return total;
}

export async function removeGlobalCredentialsAfterAdminReset(
  registry: Pick<Registry, "getExtensionUsages">,
  dispatch: AdminResetDispatch,
  tenantId: string,
  userId: string,
): Promise<WriteFailure | undefined> {
  for (const cleanup of adminResetCleanups(registry)) {
    const result = await dispatch.writeAs(createSystemUser(tenantId), cleanup.removeQn, {
      userId,
    });
    if (!result.isSuccess) return result;
  }
  return undefined;
}

declare module "@cosmicdrift/kumiko-framework/engine" {
  interface KumikoExtensionOptionsMap {
    [EXT_ADMIN_RESET_CLEANUP]: AdminResetCleanup;
  }
}
