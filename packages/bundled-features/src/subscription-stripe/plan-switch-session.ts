import { createHash } from "node:crypto";
import type { SubscriptionProviderPlugin } from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { ConflictError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import Stripe from "stripe";
import { resolvePricesViaCache, type StripePriceCache } from "./plugin-methods.ts";
import type { StripeCtxRuntime } from "./runtime.ts";

// createPlanSwitchSession — Customer-Portal subscription_update_confirm flow.
//
// Stripe's Customer Portal enforces at most one price per product per
// billing-portal *configuration* under `features.subscription_update.
// products[].prices` — two allowed prices that share both product and
// interval would silently collide (only one survives). This plugin instead
// fails fast at switch-time so a catalog misconfiguration surfaces
// immediately rather than as a customer picking a price that quietly does
// nothing in the portal.
//
// Configurations are content-addressed: the hash over the sorted
// product:price pairs is both the in-process cache key and the
// configuration's own `metadata.kumikoPlanSwitch` (checked via `list()`
// before creating), so concurrent switch-plan calls across process restarts reuse
// one Stripe-side configuration per distinct catalog price-set instead of
// creating a new one per request — Stripe has no "find configuration by
// price-set" lookup of its own.

// In-process cache from priceSetHash → Stripe configuration id, one per
// factory mount (constructed in feature.ts and threaded through exactly
// like priceCache) rather than module-global — a module-global cache would
// leak state across independent test runs and across two mounts of this
// factory in the same process. Configurations are looked up by content-
// addressed hash via `list()` first, so a process restart or a second
// in-flight call still converges on one Stripe-side configuration per
// distinct catalog price-set instead of creating a new one per request.
export type PortalConfigurationCache = Map<string, string>;
const PLAN_SWITCH_METADATA_KEY = "kumikoPlanSwitch";

function resolveProductId(product: string | Stripe.Product | Stripe.DeletedProduct): string {
  return typeof product === "string" ? product : product.id;
}

/** Both our own pre-Stripe-call product+interval collision check and a live
 *  `StripeInvalidRequestError` from `configurations.create()`
 *  surface the same underlying misconfiguration (two plan tiers sharing one
 *  Stripe product) — mapped to the same `UnprocessableError` so the panel
 *  only needs one i18nKey to translate. */
function planTiersShareProductError(cause: unknown): UnprocessableError {
  return new UnprocessableError("plan_tiers_share_product", {
    i18nKey: "billing-foundation.errors.planTiersShareProduct",
    message:
      "subscription-stripe: the Stripe Customer Portal rejected this configuration — every plan tier needs its own Stripe product.",
    ...(cause instanceof Error && { cause }),
  });
}

/** Stripe rejects a portal-configuration whose `subscription_update.products`
 *  entries collide (e.g. two prices for one product) with a
 *  `StripeInvalidRequestError` — matched defensively on both `param` and
 *  `message` since Stripe doesn't document a stable machine-readable code
 *  for this case. */
function isPlanTiersShareProductStripeError(error: unknown): boolean {
  if (!(error instanceof Stripe.errors.StripeInvalidRequestError)) return false;
  return (
    (typeof error.param === "string" && error.param.includes("subscription_update")) ||
    error.message.includes("subscription_update")
  );
}

function priceSetHash(prices: readonly Stripe.Price[]): string {
  const productPricePairs = prices
    .map((price) => `${resolveProductId(price.product)}:${price.id}`)
    .sort(compareByCodepoint);
  return createHash("sha256").update(productPricePairs.join(",")).digest("hex").slice(0, 16);
}

/** Auto-paginates `configurations.list()` — a tenant with more than one page
 *  of active portal configurations (100+, Stripe's max page size) would
 *  otherwise miss a matching hash on later pages and create a duplicate
 *  configuration. Manual `starting_after` paging (rather than `for await`
 *  over the SDK's async-iterable list response) keeps this callable with a
 *  plain `{ data, has_more }` mock in unit tests. */
async function listActivePortalConfigurations(
  stripe: Stripe,
): Promise<readonly Stripe.BillingPortal.Configuration[]> {
  const configurations: Stripe.BillingPortal.Configuration[] = [];
  let startingAfter: string | undefined;
  for (;;) {
    const page = await stripe.billingPortal.configurations.list({
      active: true,
      limit: 100,
      ...(startingAfter !== undefined && { starting_after: startingAfter }),
    });
    configurations.push(...page.data);
    if (!page.has_more) break;
    const last = page.data.at(-1);
    if (!last) break;
    startingAfter = last.id;
  }
  return configurations;
}

function portalProducts(
  prices: readonly Stripe.Price[],
): Stripe.BillingPortal.ConfigurationCreateParams.Features.SubscriptionUpdate.Product[] {
  const seenProductInterval = new Set<string>();
  for (const price of prices) {
    const productId = resolveProductId(price.product);
    const interval = price.recurring?.interval ?? "one_time";
    const productIntervalKey = `${productId}:${interval}`;
    if (seenProductInterval.has(productIntervalKey)) {
      throw new UnprocessableError("plan_tiers_share_product", {
        i18nKey: "billing-foundation.errors.planTiersShareProduct",
        message: `subscription-stripe: switch-plan's allowed prices include two prices for product "${productId}" at interval "${interval}" — the Stripe Customer Portal only supports one price per product per interval in a single configuration; every plan tier needs its own Stripe product.`,
      });
    }
    seenProductInterval.add(productIntervalKey);
  }
  const pricesByProduct = Map.groupBy(prices, (price) => resolveProductId(price.product));
  return [...pricesByProduct].map(([product, group]) => ({
    product,
    prices: group.map((price) => price.id),
  }));
}

async function createPortalConfiguration(
  stripe: Stripe,
  hash: string,
  products: Stripe.BillingPortal.ConfigurationCreateParams.Features.SubscriptionUpdate.Product[],
): Promise<string> {
  try {
    const created = await stripe.billingPortal.configurations.create({
      features: {
        subscription_update: {
          enabled: true,
          default_allowed_updates: ["price"],
          proration_behavior: "create_prorations",
          products,
        },
        payment_method_update: { enabled: true },
        invoice_history: { enabled: true },
      },
      metadata: { [PLAN_SWITCH_METADATA_KEY]: hash },
    });
    return created.id;
  } catch (error) {
    if (isPlanTiersShareProductStripeError(error)) throw planTiersShareProductError(error);
    throw error;
  }
}

async function resolvePortalConfiguration(
  stripe: Stripe,
  portalConfigCache: PortalConfigurationCache,
  prices: readonly Stripe.Price[],
): Promise<{ readonly id: string; readonly hash: string }> {
  const hash = priceSetHash(prices);
  const cached = portalConfigCache.get(hash);
  if (cached) return { id: cached, hash };

  const products = portalProducts(prices);
  const existing = await listActivePortalConfigurations(stripe);
  const found = existing.find(
    (configuration) => configuration.metadata?.[PLAN_SWITCH_METADATA_KEY] === hash,
  );
  const id = found?.id ?? (await createPortalConfiguration(stripe, hash, products));
  portalConfigCache.set(hash, id);
  return { id, hash };
}

export type StripePlanSwitchOptions = Parameters<
  NonNullable<SubscriptionProviderPlugin["createPlanSwitchSession"]>
>[1];

// The line item to move to the target price, or why this subscription cannot be switched.
function itemToSwitch(
  items: readonly Stripe.SubscriptionItem[],
  options: StripePlanSwitchOptions,
): Stripe.SubscriptionItem {
  const subscriptionName = `subscription "${options.providerSubscriptionId}"`;
  // The portal's subscription_update_confirm flow does not reliably swap one position of several.
  if (items.length > 1) {
    throw new UnprocessableError("plan_switch_with_quantities", {
      i18nKey: "billing-foundation.errors.planSwitchWithQuantities",
      message: `subscription-stripe: ${subscriptionName} has ${items.length} line items; switching plans with booked quantity positions is not supported.`,
    });
  }
  const item = items[0];
  if (!item) {
    throw new Error(`subscription-stripe: ${subscriptionName} has no line item to switch.`);
  }
  if (item.price.id === options.targetPriceId) {
    throw new ConflictError({
      i18nKey: "billing-foundation.errors.alreadyOnPlan",
      message: `subscription-stripe: ${subscriptionName} is already on price "${options.targetPriceId}".`,
    });
  }
  if (!options.allowedPriceIds.includes(options.targetPriceId)) {
    throw new Error(
      `subscription-stripe: target price "${options.targetPriceId}" is not one of the catalog's allowed prices.`,
    );
  }
  return item;
}

export function createStripePlanSwitchSession(
  runtime: StripeCtxRuntime,
  cache: StripePriceCache,
  portalConfigCache: PortalConfigurationCache,
) {
  return async (
    ctx: HandlerContext,
    options: StripePlanSwitchOptions,
  ): Promise<{ url: string }> => {
    await runtime.assertBillingLive(ctx, "switch-plan");
    const stripe = await runtime.clientForCtx(ctx);

    const subscription = await stripe.subscriptions.retrieve(options.providerSubscriptionId);
    const item = itemToSwitch(subscription.items.data, options);
    await resolvePricesViaCache(runtime, cache, ctx, options.allowedPriceIds);
    const prices = options.allowedPriceIds.flatMap((priceId) => cache.get(priceId) ?? []);
    // A transient prices.retrieve failure would otherwise yield a different
    // priceSetHash and persist an incomplete portal configuration at Stripe.
    if (prices.length !== options.allowedPriceIds.length) {
      throw new UnprocessableError("price_unavailable", {
        i18nKey: "billing-foundation.errors.priceUnavailable",
      });
    }
    const { id: configurationId, hash } = await resolvePortalConfiguration(
      stripe,
      portalConfigCache,
      prices,
    );
    const customerId =
      typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;

    try {
      const session = await stripe.billingPortal.sessions.create({
        customer: customerId,
        configuration: configurationId,
        flow_data: {
          type: "subscription_update_confirm",
          subscription_update_confirm: {
            subscription: options.providerSubscriptionId,
            items: [{ id: item.id, price: options.targetPriceId, quantity: item.quantity ?? 1 }],
          },
          after_completion: { type: "redirect", redirect: { return_url: options.returnUrl } },
        },
      });
      return { url: session.url };
    } catch (error) {
      // A cached configuration id that Stripe now rejects (deleted/archived
      // out-of-band) must not poison every subsequent switch for the same
      // price-set — evict it so the next call re-searches/re-creates.
      portalConfigCache.delete(hash);
      // Not mapped to plan_tiers_share_product: a sessions.create error under
      // flow_data.subscription_update_confirm.* is a different problem (inactive
      // target price, wrong item) and mapping it would hide the real cause.
      throw error;
    }
  };
}
