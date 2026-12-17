import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { readFeatureExportFn } from "../shared/index.ts";
import type { TierTenantRestrictions } from "./tier-tenant-restrictions.ts";

export function tierTenantRestrictionsFromFeature(
  feature: FeatureDefinition,
): TierTenantRestrictions | undefined {
  return readFeatureExportFn<() => TierTenantRestrictions | undefined>(
    feature,
    "tierTenantRestrictions",
  )?.();
}
