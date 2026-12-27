// EXT_USER_DATA hooks for the ad-reward-claim entity (GDPR Art. 20 export / Art. 17 erasure).
// Lives apart from ad-reward so consumers without the user-data-rights pipeline don't pull a hard
// dependency.

import {
  createEventStoreExecutor,
  entityTableFromRegistry,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
  type UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import { CLAIM_ENTITY_NAME } from "../constants.ts";
import { adRewardClaimEntity } from "../entity.ts";

type ClaimsContext = Pick<UserDataHookCtx, "db" | "registry">;

function claimTableFromRegistry(registry: ClaimsContext["registry"]) {
  return entityTableFromRegistry(registry, CLAIM_ENTITY_NAME, adRewardClaimEntity);
}

type ClaimRow = { readonly id: string } & Record<string, unknown>;

function claimsOf({ db, registry }: ClaimsContext, userId: string): Promise<readonly ClaimRow[]> {
  return selectMany<ClaimRow>(db, claimTableFromRegistry(registry), {
    tenantId: db.tenantId,
    userId,
  });
}

/**
 * Forgets every claim of one user in the tenant of `ctx.db`, for an app without user-data-rights.
 * It purges for good: a write handler calling it declares `agent: { risk: "high" }`, and it
 * authorises the caller to erase that user.
 */
export async function forgetAdClaims(ctx: ClaimsContext, userId: string): Promise<void> {
  const executor = createEventStoreExecutor(
    claimTableFromRegistry(ctx.registry),
    adRewardClaimEntity,
    { entityName: CLAIM_ENTITY_NAME },
  );
  const systemUser = createSystemUser(ctx.db.tenantId);
  // No batch forget on the executor. The caller's transaction rolls back all of them if one fails.
  for (const row of await claimsOf(ctx, userId)) {
    const result = await executor.forget({ id: row.id }, systemUser, ctx.db);
    if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
  }
}

export const adRewardClaimExportHook: UserDataExportHook = async (ctx) => {
  const rows = await claimsOf(ctx, ctx.userId);
  if (rows.length === 0) return null;
  return { entity: CLAIM_ENTITY_NAME, rows };
};

// Both strategies forget: userId is required and the claims only feed per-user limit and cooldown
// counters, so there is no retention interest and nothing to keep once the user is gone.
export const adRewardClaimDeleteHook: UserDataDeleteHook = async (ctx) => {
  await forgetAdClaims(ctx, ctx.userId);
};
