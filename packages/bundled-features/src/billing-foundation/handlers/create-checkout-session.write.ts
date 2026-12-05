// create-checkout-session — Tenant admin clicks "Upgrade to Pro" (or
// chooses between card/PayPal/Apple Pay). The handler reads providerName
// from the payload, looks up the plugin, calls
// `plugin.createCheckoutSession(ctx, ...)`, and returns the hosted-page URL.
// The tenant admin is redirected there.
//
// **Multi-provider path:** payload.providerName is the entityName
// of a registered plugin ("stripe" / "paypal" / "mollie" / ...).
// The app builder shows a UI list of mounted providers; the customer
// selects one, and this handler dispatches to the matching plugin.
//
// **Tenant resolution:** ctx.user.tenantId is passed to the provider as
// metadata. On the subsequent webhook (subscription.created),
// verifyAndParseWebhook reads it back from the provider payload and
// resolves the tenant.
//
// **Hardening:** successUrl/cancelUrl must share `options.baseUrl`'s
// origin; mode:"subscription" requires priceId to be a known price of the
// target provider (and, with a catalog, to map to one of its plans); a
// tenant with an existing non-terminal subscription must use
// billing-foundation:write:switch-plan instead. Plan-driven callers should
// prefer start-plan-checkout/switch-plan over calling this handler with a
// hand-picked priceId.

import { defineWriteHandler, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import {
  assertCheckoutAllowed,
  CHECKOUT_START_RATE_LIMIT,
  type OpenCheckoutInput,
  openCheckout,
  startProviderCheckout,
} from "../checkout-core.ts";
import {
  assertValidOrderItem,
  consentCheckoutFields,
  consentPayloadSchema,
  prepareConsent,
  recordConsent,
} from "../consumer-protection/consent-gate.ts";
import { subscriptionItemsSchema } from "../events.ts";
import { withOwnProviderCustomer } from "../one-off-customer.ts";
import type {
  ProviderPrice,
  ResolvedBillingFoundationOptions,
  SubscriptionProviderPlugin,
} from "../types.ts";

const createCheckoutSessionSchema = z.object({
  /** Welcher Provider — entityName eines registrierten subscription-
   *  Plugins ("stripe" / "paypal" / ...). */
  providerName: z.string().min(1).max(50),
  /** Provider-eigene price/plan-ID. */
  priceId: z.string().min(1).max(200),
  /** Where the customer lands after a successful checkout. */
  successUrl: z.string().url(),
  /** Where the customer lands if they cancel. */
  cancelUrl: z.string().url(),
  /** Optional: existing provider customer when the tenant already
   *  has an account with the provider (= plan change instead of a new
   *  registration). */
  providerCustomerId: z.string().max(200).optional(),
  /** Optional: `"payment"` for a one-off checkout (e.g. credit top-up)
   *  instead of a recurring subscription. Defaults to `"subscription"`. */
  mode: z.enum(["subscription", "payment"]).optional(),
  /** Optional quantity positions (seats, add-ons) bought with the plan price; only prices in
   *  the provider's `quantityPriceIds` pass checkout-core's allowlist. */
  lineItems: subscriptionItemsSchema.optional(),
  /** Optional: provider-computed tax with tax-id collection; needs `supportsAutomaticTax`. */
  automaticTax: z.boolean().optional(),
});

export function createCheckoutSessionHandler(options: ResolvedBillingFoundationOptions) {
  const consumerProtection = options.consumerProtection;
  const schema = consumerProtection
    ? createCheckoutSessionSchema.extend({ consent: consentPayloadSchema.optional() }).strict()
    : createCheckoutSessionSchema;
  return defineWriteHandler({
    name: "create-checkout-session",
    description:
      'Opens a hosted checkout page at the named subscription provider for the caller\'s tenant and returns its URL; use it when a tenant admin wants to make a one-off payment (mode: "payment") or subscribe to a price already known to be valid. Redirect URLs must share the configured baseUrl origin. Prefer billing-foundation:write:start-plan-checkout / :switch-plan for catalog-driven plan purchases.',
    schema,
    // Tenant-Admin-only — the tenant must deliberately configure its own
    // subscription. SystemAdmin as a fallback for operator-initiated flows.
    access: { roles: ["TenantAdmin", "SystemAdmin"] },
    rateLimit: CHECKOUT_START_RATE_LIMIT,
    handler: async (event, ctx) => {
      const payload = event.payload;

      const openOptions = {
        baseUrl: options.baseUrl,
        catalog: options.catalog,
        now: options.now,
        authorizeOneOffCheckout: options.authorizeOneOffCheckout,
      };
      const requestedInput: OpenCheckoutInput = {
        providerName: payload.providerName,
        priceId: payload.priceId,
        successUrl: payload.successUrl,
        cancelUrl: payload.cancelUrl,
        ...(payload.providerCustomerId && { providerCustomerId: payload.providerCustomerId }),
        ...(payload.mode && { mode: payload.mode }),
        ...(payload.lineItems && { lineItems: payload.lineItems }),
        ...(payload.automaticTax && { automaticTax: payload.automaticTax }),
      };
      const checkoutInput = await withOwnProviderCustomer(ctx, requestedInput);

      if (!consumerProtection) {
        const result = await openCheckout(ctx, openOptions, checkoutInput);
        return {
          isSuccess: true as const,
          data: { url: result.url, providerName: result.providerName },
        };
      }

      const mode = payload.mode ?? "subscription";
      const plugin = await assertCheckoutAllowed(ctx, openOptions, checkoutInput);
      const price = await lookupPrice(ctx, plugin, payload.providerName, payload.priceId);
      const orderItem =
        mode === "payment"
          ? await consumerProtection.oneOffItemLabel?.(ctx, payload.priceId)
          : undefined;
      assertValidOrderItem(orderItem, payload.priceId);
      const consent = await prepareConsent(
        ctx,
        consumerProtection,
        consentPayloadSchema.optional().parse(propertyOf(payload, "consent")),
        mode,
        payload.providerName,
      );
      const result = await startProviderCheckout(ctx, plugin, {
        ...checkoutInput,
        ...consentCheckoutFields(consent),
      });
      await recordConsent(ctx, consent, {
        tier: mode === "subscription" ? (plugin.priceToTier?.[payload.priceId] ?? null) : null,
        priceId: payload.priceId,
        price,
        providerName: payload.providerName,
        ...(orderItem && { orderItem }),
      });

      return {
        isSuccess: true as const,
        data: { url: result.url, providerName: result.providerName },
      };
    },
  });
}

// The price is part of the consent record, so it must be known before the
// buyer is sent to the provider.
export async function lookupPrice(
  ctx: HandlerContext,
  plugin: SubscriptionProviderPlugin,
  providerName: string,
  priceId: string,
): Promise<ProviderPrice> {
  if (!plugin.retrievePrices) {
    throw new InternalError({
      message: `billing-foundation: provider "${providerName}" lacks retrievePrices, required by consumerProtection`,
    });
  }
  let price: ProviderPrice | undefined;
  try {
    const prices = await plugin.retrievePrices(ctx, [priceId]);
    price = prices.find((p) => p.priceId === priceId);
  } catch (cause) {
    throw priceUnavailable(priceId, cause);
  }
  if (!price) throw priceUnavailable(priceId);
  return price;
}

function priceUnavailable(priceId: string, cause?: unknown): UnprocessableError {
  return new UnprocessableError("price_unavailable", {
    i18nKey: "billing-foundation.errors.priceUnavailable",
    message: `billing-foundation: no live price resolved for priceId "${priceId}"`,
    ...(cause instanceof Error && { cause }),
  });
}
