import { isFeatureEnabledForTenant } from "../engine/tier-resolver-extension.ts";
import type { TenantId } from "../engine/types/identifiers.ts";
import { FeatureDisabledError } from "../errors/index.ts";
import type { DispatchContext } from "./dispatch-context.ts";

/** The error for a write to return. Without a feature resolver (tests, apps without toggles) everything is on. */
export async function checkFeatureEnabled(
  { effectiveFeatures, registry }: DispatchContext,
  handlerType: string,
  tenantId: TenantId,
): Promise<FeatureDisabledError | undefined> {
  const feature = registry.getHandlerFeature(handlerType);
  if (!effectiveFeatures || !feature) return undefined;
  const enabled = await isFeatureEnabledForTenant(effectiveFeatures, tenantId, feature);
  return enabled ? undefined : new FeatureDisabledError(feature, handlerType);
}

export async function ensureFeatureEnabled(
  ctx: DispatchContext,
  handlerType: string,
  tenantId: TenantId,
): Promise<void> {
  const disabled = await checkFeatureEnabled(ctx, handlerType, tenantId);
  if (disabled) throw disabled;
}
