// switch-plan — a tenant-admin/purchase-role switches an existing,
// non-terminal subscription to a different plan tier. A provider with a hosted
// switch session answers `{ url }`; a provider that switches in-app (preview +
// apply) applies the switch right here and answers `{ applied: true }`.
// Only registered when `createBillingFoundationFeature` gets a `catalog`.

import {
  defineWriteHandler,
  type HandlerContext,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { assertRedirectOrigins, isNonEmptyStringArray, joinBaseUrl } from "../checkout-core.ts";
import {
  type ConsentPayload,
  consentPayloadSchema,
  prepareConsent,
  recordConsent,
} from "../consumer-protection/consent-gate.ts";
import { assertNoPendingPlanSwitch, recordPlanSwitchRequested } from "../pending-plan-switch.ts";
import { purchaseRolesOf } from "../plan-catalog.ts";
import { type PreparedPlanSwitch, preparePlanSwitch } from "../plan-switch.ts";
import type { BillingPlanCatalog, ResolvedBillingFoundationOptions } from "../types.ts";

export function createSwitchPlanHandler(
  options: ResolvedBillingFoundationOptions,
  catalog: BillingPlanCatalog,
) {
  const plans = catalog.plans;
  if (!isNonEmptyStringArray(plans)) {
    throw new Error("switch-plan: catalog.plans must not be empty");
  }
  const consumerProtection = options.consumerProtection;
  const tierSchema = z.object({ tier: z.enum(plans) });
  const schema = (
    consumerProtection
      ? tierSchema.extend({ consent: consentPayloadSchema.optional() })
      : tierSchema
  ).strict();

  return defineWriteHandler({
    name: "switch-plan",
    returnsSecret: true,
    description:
      "Switches the existing subscription to another plan tier: opens the provider's confirmation page (answers { url }), or applies the switch in-app for providers that preview and apply themselves (answers { applied: true }; send consent when consumer protection is configured).",
    schema,
    access: { roles: purchaseRolesOf(catalog) },
    handler: async (
      event,
      ctx,
    ): Promise<WriteResult<{ readonly url: string } | { readonly applied: true }>> => {
      const payload = event.payload;
      const prepared = await preparePlanSwitch(ctx, catalog, payload.tier, "switch-plan");
      const { plugin } = prepared.provider;

      if (plugin.createPlanSwitchSession) {
        const baseUrl = options.baseUrl ?? "";
        const returnUrl = joinBaseUrl(baseUrl, catalog.returnPath ?? catalog.successPath);
        assertRedirectOrigins([returnUrl], options.baseUrl);
        const result = await plugin.createPlanSwitchSession(ctx, {
          providerSubscriptionId: prepared.subscription.providerSubscriptionId,
          targetPriceId: prepared.target.priceId,
          allowedPriceIds: prepared.allowedPriceIds,
          returnUrl,
        });
        return { isSuccess: true as const, data: { url: result.url } };
      }

      return applyInApp(prepared, payload, ctx, options);
    },
  });
}

// Consent and the pending marker are recorded before the provider call, and a failing apply rolls
// the whole handler back. The webhook later picks the consent up again through pendingSwitchConsentId.
async function applyInApp(
  prepared: PreparedPlanSwitch,
  payload: { readonly tier: string; readonly consent?: ConsentPayload },
  ctx: HandlerContext,
  options: ResolvedBillingFoundationOptions,
) {
  const { plugin, name: providerName } = prepared.provider;
  if (!plugin.applyPlanSwitch) {
    throw new InternalError({
      message: `billing-foundation: provider "${providerName}" has neither createPlanSwitchSession nor applyPlanSwitch`,
    });
  }
  await assertNoPendingPlanSwitch(ctx, options.now());
  const consent = options.consumerProtection
    ? await prepareConsent(
        ctx,
        options.consumerProtection,
        payload.consent,
        "subscription",
        providerName,
      )
    : undefined;
  if (consent) {
    await recordConsent(ctx, consent, {
      tier: payload.tier,
      priceId: prepared.target.priceId,
      price: prepared.target.price,
      providerName,
    });
  }
  await recordPlanSwitchRequested(ctx, {
    tier: payload.tier,
    priceId: prepared.target.priceId,
    now: options.now(),
  });
  await plugin.applyPlanSwitch(ctx, {
    providerSubscriptionId: prepared.subscription.providerSubscriptionId,
    targetPriceId: prepared.target.priceId,
    tenantId: ctx.user.tenantId,
  });
  return { isSuccess: true as const, data: { applied: true as const } };
}
