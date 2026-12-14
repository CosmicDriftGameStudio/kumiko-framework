import type { TenantId, WriteHandlerDef } from "@cosmicdrift/kumiko-framework/engine";
import {
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";

/** tier name -> the only tenants that may hold it; a tier not listed is open to every tenant. */
export type TierTenantRestrictions = Readonly<Record<string, readonly TenantId[]>>;

export const TIER_NOT_ALLOWED_FOR_TENANT = "tier_not_allowed_for_tenant";

export function isTierAllowedForTenant(
  restrictions: TierTenantRestrictions | undefined,
  tenantId: string,
  tier: string,
): boolean {
  const allowed = restrictions?.[tier];
  return allowed === undefined || allowed.some((id) => id === tenantId);
}

// One check for every path that stores a tier (set-tenant-tier, the tier-assignment
// create/update the billing sync uses): they write through the executor, so validation
// hooks never see them.
export function tierRestrictionFailure(
  restrictions: TierTenantRestrictions | undefined,
  tenantId: TenantId,
  tier: string,
): WriteFailure | null {
  if (isTierAllowedForTenant(restrictions, tenantId, tier)) return null;
  return writeFailure(
    new UnprocessableError(TIER_NOT_ALLOWED_FOR_TENANT, {
      message: `Tier "${tier}" is reserved for specific tenants and cannot be assigned to tenant ${tenantId}.`,
      i18nKey: "tier-admin.error.tierNotAllowedForTenant",
      details: { tier, tenantId },
    }),
  );
}

// The row belongs to the tenant of the calling user (the billing sync dispatches as the
// tenant's system user), so that tenant is the one a restricted tier is checked against.
export function withTierTenantRestriction<THandler extends WriteHandlerDef>(
  def: THandler,
  restrictions: TierTenantRestrictions | undefined,
  readTier: (payload: Readonly<Record<string, unknown>>) => unknown,
): THandler {
  if (restrictions === undefined) return def;
  return {
    ...def,
    handler: async (event, ctx) => {
      const tier = isPlainObject(event.payload) ? readTier(event.payload) : undefined;
      const failure =
        typeof tier === "string"
          ? tierRestrictionFailure(restrictions, event.user.tenantId, tier)
          : null;
      return failure ?? def.handler(event, ctx);
    },
  };
}

export function validateTierTenantRestrictions(
  restrictions: TierTenantRestrictions,
  opts: {
    readonly tierMap?: Readonly<Record<string, unknown>> | undefined;
    readonly defaultTier?: string | undefined;
    readonly trial?: { readonly tier: string } | undefined;
  },
): void {
  for (const tier of Object.keys(restrictions)) {
    if (opts.tierMap !== undefined && !(tier in opts.tierMap)) {
      throw new Error(
        `tier-engine: tierTenantRestrictions names "${tier}", which is not in tierMap`,
      );
    }
    if (tier === opts.defaultTier) {
      throw new Error(
        `tier-engine: defaultTier "${tier}" cannot be restricted, every new tenant is assigned it`,
      );
    }
    if (tier === opts.trial?.tier) {
      throw new Error(
        `tier-engine: trial.tier "${tier}" cannot be restricted, every new tenant gets its features during the trial`,
      );
    }
  }
}
