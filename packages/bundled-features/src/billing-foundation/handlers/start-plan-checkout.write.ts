// start-plan-checkout — a tenant-admin/purchase-role picks a plan tier from
// the catalog while the tenant has no non-terminal subscription. Resolves
// the tier's live price server-side and opens a hosted checkout for it.
// Only registered when `createBillingFoundationFeature` gets a `catalog`.

import { defineWriteHandler, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { FeatureDisabledError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import {
  assertBillingEnabled,
  assertNoActiveSubscription,
  CHECKOUT_START_RATE_LIMIT,
  isNonEmptyStringArray,
  joinBaseUrl,
  listOfferedCatalogProviders,
  openCheckout,
  type ResolvedProvider,
} from "../checkout-core.ts";
import {
  consentCheckoutFields,
  consentPayloadSchema,
  prepareConsent,
  recordConsent,
} from "../consumer-protection/consent-gate.ts";
import { purchaseRolesOf, resolvePlanPrices } from "../plan-catalog.ts";
import { assertPlanFits } from "../plan-fit.ts";
import type { BillingPlanCatalog, ResolvedBillingFoundationOptions } from "../types.ts";
import { BILLING_FOUNDATION_FEATURE } from "../web/constants.ts";

/** The provider this checkout goes to: the named one if it is live, the only
 *  live one if the buyer had no choice, otherwise a client error. */
async function pickCheckoutProvider(
  ctx: HandlerContext,
  catalog: BillingPlanCatalog,
  requestedName: string | undefined,
): Promise<ResolvedProvider> {
  const offered = await listOfferedCatalogProviders(ctx, catalog);
  if (requestedName !== undefined) {
    const chosen = offered.find((provider) => provider.name === requestedName);
    if (!chosen) {
      throw new UnprocessableError("provider_not_offered", {
        i18nKey: "billing-foundation.errors.providerNotOffered",
        message: `subscription-foundation: provider "${requestedName}" is not offered by this catalog right now`,
      });
    }
    return chosen;
  }
  const [only, second] = offered;
  if (!only) throw new FeatureDisabledError(BILLING_FOUNDATION_FEATURE, "start-plan-checkout");
  if (second) {
    throw new UnprocessableError("provider_required", {
      i18nKey: "billing-foundation.errors.providerRequired",
      message: "subscription-foundation: several providers are offered, name one as providerName",
    });
  }
  return only;
}

async function runningTrialEnd(
  ctx: HandlerContext,
  catalog: BillingPlanCatalog,
  now: Temporal.Instant,
): Promise<number | undefined> {
  if (!catalog.trialEndsAtEpochMs) return undefined;
  const endsAt = await catalog.trialEndsAtEpochMs(ctx.db, ctx.user.tenantId);
  return endsAt !== null && endsAt > now.epochMilliseconds ? endsAt : undefined;
}

export function createStartPlanCheckoutHandler(
  options: ResolvedBillingFoundationOptions,
  catalog: BillingPlanCatalog,
) {
  const plans = catalog.plans;
  if (!isNonEmptyStringArray(plans)) {
    throw new Error("start-plan-checkout: catalog.plans must not be empty");
  }
  const consumerProtection = options.consumerProtection;
  const tierSchema = z.object({ tier: z.enum(plans), providerName: z.string().min(1).optional() });
  const schema = (
    consumerProtection
      ? tierSchema.extend({ consent: consentPayloadSchema.optional() })
      : tierSchema
  ).strict();

  return defineWriteHandler({
    name: "start-plan-checkout",
    description:
      "Starts a hosted checkout for a plan tier when the tenant has no active subscription; the server picks price and redirect URLs. Name the provider with providerName when the catalog offers several.",
    schema,
    access: { roles: purchaseRolesOf(catalog) },
    rateLimit: CHECKOUT_START_RATE_LIMIT,
    handler: async (event, ctx) => {
      const payload = event.payload;
      const { name: providerName, plugin } = await pickCheckoutProvider(
        ctx,
        catalog,
        payload.providerName,
      );
      await assertBillingEnabled(ctx, plugin, "start-plan-checkout");

      const existing = await assertNoActiveSubscription(ctx, options.now());
      await assertPlanFits(ctx, catalog, payload.tier);

      const prices = await resolvePlanPrices(ctx, plugin, catalog);
      const resolved = prices.get(payload.tier);
      if (!resolved) {
        throw new UnprocessableError("price_unavailable", {
          i18nKey: "billing-foundation.errors.priceUnavailable",
          message: `subscription-foundation: no live price resolved for tier "${payload.tier}"`,
        });
      }

      const consent = consumerProtection
        ? await prepareConsent(
            ctx,
            consumerProtection,
            consentPayloadSchema.optional().parse(propertyOf(payload, "consent")),
            "subscription",
            providerName,
          )
        : undefined;

      const trialEndsAtEpochMs = await runningTrialEnd(ctx, catalog, options.now());

      const baseUrl = options.baseUrl ?? "";
      const result = await openCheckout(
        ctx,
        {
          baseUrl: options.baseUrl,
          catalog,
          now: options.now,
          billingEnabledChecked: true,
          checkedSubscription: existing,
        },
        {
          providerName,
          priceId: resolved.priceId,
          successUrl: joinBaseUrl(baseUrl, catalog.successPath),
          cancelUrl: joinBaseUrl(baseUrl, catalog.cancelPath),
          mode: "subscription",
          ...(catalog.automaticTax === true && { automaticTax: true }),
          ...(trialEndsAtEpochMs !== undefined && { trialEndsAtEpochMs }),
          ...(consent && consentCheckoutFields(consent)),
          ...(existing?.providerName === providerName &&
            existing.providerCustomerId && { providerCustomerId: existing.providerCustomerId }),
        },
      );

      if (consent) {
        await recordConsent(ctx, consent, {
          tier: payload.tier,
          priceId: resolved.priceId,
          price: resolved.price,
          providerName,
        });
      }

      return { isSuccess: true as const, data: { url: result.url } };
    },
  });
}
