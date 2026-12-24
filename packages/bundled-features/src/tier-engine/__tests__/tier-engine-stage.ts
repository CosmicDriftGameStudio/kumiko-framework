// Shared stage of the tier-engine tests: operators assign tiers over HTTP, tenants read them back.

import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  type FeatureDefinition,
  findTierResolverUsage,
  type Registry,
  requireTierResolverPlugin,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { setupTestStackForSuite, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { configStackOptions } from "../../config/__tests__/config-stage.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { createTierEngineFeature } from "../feature.ts";
import { TierEngineHandlers, TierEngineQueries } from "../web/constants.ts";

export type Assignment = {
  readonly id: string;
  readonly tenantId: string;
  readonly tier: string;
  readonly source: string;
  readonly insertedById: string | null;
};
type Saved = { readonly data: Assignment; readonly isNew: boolean };
type Granted = { readonly tenantId: string; readonly tier: string; readonly isNew: boolean };

/** Assigns tiers to tenants from a tenant of its own that has none. */
export const operator = userOfNewTenant(["SystemAdmin"]);

export function tierStage(
  tierEngine: FeatureDefinition = createTierEngineFeature(),
  features: readonly FeatureDefinition[] = [],
) {
  const stack = setupTestStackForSuite(() =>
    configStackOptions([createTenantFeature(), tierEngine, ...features]),
  );
  const { create, update, setTenantTier } = TierEngineHandlers;
  const changeTo = (id: string, tier: string) => ({ id, version: 1, changes: { tier } });

  return {
    stack,
    create: (user: SessionUser, tier: string) => stack.http.writeOk<Saved>(create, { tier }, user),
    createRefusal: (user: SessionUser, tier: string) => stack.http.writeErr(create, { tier }, user),
    /** Changes an assignment nobody has changed since it was created. */
    update: (user: SessionUser, id: string, tier: string) =>
      stack.http.writeOk<Saved>(update, changeTo(id, tier), user),
    updateRefusal: (user: SessionUser, id: string, tier: string) =>
      stack.http.writeErr(update, changeTo(id, tier), user),

    grant: (tenantId: TenantId, tier: string) =>
      stack.http.writeOk<Granted>(setTenantTier, { tenantId, tier }, operator),
    grantRefusal: (tenantId: TenantId, tier: string, user = operator, source?: string) =>
      stack.http.writeErr(setTenantTier, { tenantId, tier, source }, user),
    grantOf: (tenantId: string) =>
      stack.http.queryOk<Assignment | null>(
        TierEngineQueries.getTenantTier,
        { tenantId },
        operator,
      ),

    activeTier: async (user: SessionUser) => {
      const { getActiveTier } = TierEngineQueries;
      const active = await stack.http.queryOk<Assignment | null>(getActiveTier, {}, user);
      return active === null ? null : active.tier;
    },
    listedTiers: async (user: SessionUser) => {
      const { list } = TierEngineQueries;
      const { rows } = await stack.http.queryOk<{ rows: Assignment[] }>(list, {}, user);
      return rows.map(({ tier }) => tier);
    },
  };
}

/** The features of a tenant as an app that mounts `tierEngine` resolves them after its start. */
export async function featureResolverOf(
  tierEngine: FeatureDefinition,
  { db, registry }: { readonly db: DbConnection; readonly registry: Registry },
) {
  const usage = findTierResolverUsage([tierEngine]);
  if (!usage) throw new Error("tier-engine did not register a tier resolver plugin");
  return requireTierResolverPlugin(usage).build({ db, registry });
}
