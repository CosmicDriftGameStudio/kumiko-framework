---
status: reference
verified: 2026-11-28
evidence: "packages/bundled-features/src/subscription-paddle/feature.ts, constants.ts, plan-switch-methods.ts; packages/server-runtime/src/boot-options/billing-option.ts; packages/bundled-features/src/billing-foundation/types.ts, events.ts, one-off-checkout-gate.ts, plan-catalog.ts; packages/bundled-features/src/cap-overview/types.ts, handlers/caps-usage.query.ts; samples/apps/use-all-bundled/e2e-billing-docs/billing-docs.screenshots.spec.ts; packages/renderer/src/web/widgets/plan-card.tsx; packages/bundled-features/src/billing-foundation/web/billing-plans-panel.tsx"
---

# Billing: plans, Paddle, one-off packs and the plan switch

Map each price of your payment provider to a plan. Checkout, webhooks and the plan cards follow from that:

```ts illustration source="samples/recipes/compose-stacks/src/app.ts"
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import {
  composeAuthStack,
  composeGdprStack,
  composeSaasStack,
  composeSecurityStack,
} from "@cosmicdrift/kumiko-dev-server/compose-stacks";
import type { RunProdAppOptions } from "@cosmicdrift/kumiko-server-runtime";

export const PRO_PRICE_ID = "price_pro_monthly";

export function appFeatures(): RunProdAppOptions["features"] {
  return [
    createConfigFeature(),
    createSecretsFeature(),
    createUserFeature(),
    createTenantFeature(),
    ...composeAuthStack(),
    ...composeSecurityStack(),
    ...composeGdprStack({ tenantLifecycle: true }),
    ...composeSaasStack({
      billing: "stripe",
      tiers: {
        defaultTier: "free",
        tierMap: {
          free: { features: [], caps: { seats: 1 } },
          pro: { features: [], caps: { seats: 25 } },
        },
      },
    }),
  ];
}

type StackBootOptions = Pick<RunProdAppOptions, "kmsMode" | "billing">;

export function bootOptions(): StackBootOptions {
  return {
    kmsMode: "required",
    billing: { stripe: { priceToTier: { [PRO_PRICE_ID]: "pro" } }, defaultTier: "free" },
  };
}
```

Pass both to the server: `await runProdApp({ features: appFeatures(), ...bootOptions() });`. `price_pro_monthly` stands for your price id from Stripe.

![Plan cards Free, Starter at 9 euros and Pro at 19 euros per month, each with the note plus VAT, and an Enterprise contact card](/screenshots/billing/plan-cards-price-note.png)

The `billing` option takes Stripe or Paddle; Mollie is mounted as a feature with `createSubscriptionMollieFeature`. Until you switch `billingLive` on, no checkout starts, so you can deploy before you sell.

| I want to… | Section |
| --- | --- |
| choose a payment provider | [Providers](#providers-and-what-they-support) |
| let Paddle handle invoices and VAT | [Paddle](#paddle) |
| show prices and a contact card | [Plan cards](#plan-cards) |
| let customers switch the plan | [Plan switch](#plan-switch-with-gross-amounts) |
| charge per seat or unit | [Quantity positions](#quantity-positions-stripe) |
| sell credits once | [One-off packs](#one-off-packs) |
| sell to consumers in the EU | [Billing consumer protection](billing-consumer-protection.md) |

## Providers and what they support

What each plugin hands to `billing-foundation`, read from the plugin objects in `subscription-stripe`, `subscription-mollie` and `subscription-paddle`. A cell with a dash means the plugin does not provide it.

| Capability | Stripe | Mollie | Paddle |
|---|---|---|---|
| Webhook verification and checkout | yes | yes | yes |
| Customer portal | yes | - (Mollie has none) | yes |
| Cancel and resume a subscription | yes | - (cancel in the Mollie dashboard or a route of your own) | yes |
| One-off packs (`oneOffPriceIds`) | yes | - | yes |
| Plan switch | through a Customer Portal session | - | in the app, with a preview of the proration |
| Quantity positions (`quantityPriceIds`) | yes | - | - |
| Live price lookup and subscription sync | yes | - | yes |
| Merchant of record | - | - | yes, Paddle issues invoice and VAT |

Only the Paddle mount is shown in full; Stripe and Mollie mount through `createSubscriptionStripeFeature` and `createSubscriptionMollieFeature`.

## Paddle

Paddle sells to the customer in its own name and issues the invoice and the VAT. Mount it through the boot option:

```ts illustration
await runProdApp({
  billing: {
    paddle: {
      priceToTier: { [env.PADDLE_PRICE_PRO]: "pro", [env.PADDLE_PRICE_TEAM]: "team" },
      oneOffPriceIds: [env.PADDLE_PRICE_CREDITS_100],
    },
    defaultTier: "free",
  },
});
```

`paddleEnvSchema({ prices: ["PRO", "TEAM", "CREDITS_100"] })` declares one `PADDLE_PRICE_<NAME>` slot per price; each must start with `pri_`.

| Setting | Where |
|---|---|
| API key, webhook secret, client token | system config keys backed by the secrets store; `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET` and `PADDLE_CLIENT_TOKEN` are bridge fallbacks |
| `environment` | `sandbox` or `live`; Paddle serves them from different API hosts |
| `billingLive` | master switch; without it a checkout fails with `feature_disabled` |
| Webhook URL | `/webhooks/subscription/paddle` |
| Default Payment Link (Paddle dashboard) | `<APP_BASE_URL>/billing/paddle-checkout`; the feature serves this page itself |

All of them are runtime config, so keys rotate and production goes live without a redeploy. Paddle.js can send any `customData` from the browser, so a webhook counts only for a checkout the server opened itself: billing-foundation records every checkout in a ledger and ignores payments and new subscriptions for transactions it does not list.

## Plan cards

`catalog.priceNoteKey` puts a small note under every price. Use it when the catalog prices are net:

```ts illustration
createBillingFoundationFeature({
  baseUrl,
  catalog: {
    successPath: "/billing?checkout=success",
    cancelPath: "/billing",
    priceNoteKey: "billing-app:plan.price-note", // { en: "plus VAT", de: "zzgl. USt." }
    contact: enterpriseContactCard,
  },
});
```

The key belongs to the app's i18n. Without it the cards show no note.

### Blocked plans

A plan the tenant cannot take yet carries `blockedReasons`, a list of ready-made text. The card lists the reasons and disables its button. `catalog.fit` fills them from the stock caps the app already declares for its write guards. `defineBillingPlanFit` returns a function from tier to its limit checks:

```ts illustration
createBillingFoundationFeature({
  baseUrl,
  catalog: {
    /* ... */
    fit: defineBillingPlanFit({
      capsForTier: (tier) => TIER_CAPS[tier],
      stockCaps: [APP_STOCK_CAP, SEAT_STOCK_CAP], // the StockCapSpec objects createStockCapGuard uses
    }),
  },
});
```

For each tier except the current one the billing plans query counts every spec's rows for the tenant against `spec.limit(capsForTier(tier))`. A tenant with more rows than the tier allows gets a reason such as "You use 5 apps, this plan allows 1." The label is the translation of the spec's optional `label` (an i18n key, read in the tenant user's locale), else the field name. A tenant holding exactly the limit still fits.

`start-plan-checkout` and `switch-plan` run the same check and answer 422 `plan_does_not_fit` (i18n key `billing-foundation.errors.planDoesNotFit`, with `used`, `limit` and `label`), so one spec protects creating rows and changing the plan. Without `fit` nothing changes. Reasons that are not stock caps are not covered: build the `BillingPlanView` or `PlanCard` props yourself for those.

A blocked card disables its `cta` button. A `ctaLink` is not rendered as a link while the card is blocked; it becomes a disabled button with the link's label. The compact variant does not list the reasons; it shows them as a tooltip on the disabled button.

## Plan switch with gross amounts

With Paddle the switch happens in the app. Before the customer confirms, `plan-switch-preview` asks Paddle for the proration:

![Confirm plan switch dialog: due now 6.67 euros including 1.06 euros VAT, credit 3.33 euros, new recurring price 23.68 euros per month including 3.78 euros VAT](/screenshots/billing/plan-switch-gross.png)

The dialog shows the amount due now with its tax, the credit for the unused time and the new recurring price as Paddle will charge it, tax included. The preview carries `amountDueNow`, `tax`, `credit`, `recurringAmount` and `recurringTax`, all in the smallest currency unit; a provider without a tax figure reports `null` and the dialog leaves the tax part out. The switch becomes active when Paddle's `subscription.updated` webhook arrives.

## Quantity positions (Stripe)

A subscription can hold more than the plan price, for example seats or add-ons. Mount `subscription-stripe` with `quantityPriceIds` (the prices allowed as quantity positions, kept out of `priceToTier`). The webhook and the sync job project every item into `SubscriptionView.items` (`{ priceId, quantity }`); the tier follows the plan position only.

- Checkout: `create-checkout-session` takes `lineItems: [{ priceId, quantity }]` next to the plan price and `automaticTax: true` (Stripe Tax with tax-id collection, prices net).
- Change later: call `setSubscriptionQuantities(ctx, { quantities })` from your own write handler, which owns the access rule. A missing price is added, a different quantity changed, `0` removes the position; Stripe prorates (`create_prorations`) and the projection follows through the webhook. A price outside `quantityPriceIds` is refused with `422 quantity_price_not_allowed`. A handler in a feature with `r.systemScope()` can pass `tenantId` to set another tenant's subscription (for example a SystemAdmin support booking); its access rule decides who may do that, and any other handler throws on a foreign `tenantId`. `runProdApp` takes the prices as `billing.stripe.quantityPriceIds`.
- Declare instead of call: pass `desiredQuantities: async (ctx) => [{ priceId, quantity }]` to `createBillingFoundationFeature` and the foundation does the rest. It sets the positions when a subscription becomes active (`subscription-created`, or a `subscription-updated` that moves the status to `active` or `trialing` from another one, such as `incomplete` after 3DS or `past_due` after a payment problem) and compares them every day, in its own maintenance job, with the provider state stored by the status sync. Only differing positions are sent; equal quantities cause no provider call. A difference found in the daily run is logged as a warning (tenant, price, desired, actual) and corrected. Each tenant runs on its own with retries, so one failing account blocks no other. Name every quantity price your app uses, with `0` when it has none: only named positions are touched, so a surplus position at the provider that you do not name is never corrected. An update that only changes quantities does not trigger a comparison, so a handler that calls `setSubscriptionQuantities` inside its own transaction is not overwritten by its own echo; the daily run corrects drift. Without `desiredQuantities` nothing changes. A provider without `setQuantities`, billing that is not live, or a price outside `quantityPriceIds` is not retried: the run ends with `applied: false` (the last case also logs a warning).
- A plan switch swaps only the plan position. Mollie and Paddle do not implement quantity positions. On Stripe, a subscription with several positions cannot switch plans online: `switch-plan` rejects it with `billing-foundation.errors.planSwitchWithQuantities` and the customer has to go through support.

## One-off packs

A one-off checkout (mode `payment`) is open only for prices in the provider's `oneOffPriceIds`; an empty list closes them all. Without a further gate every listed price is open to any TenantAdmin. `authorizeOneOffCheckout` adds the app's own rule, for example "credit packs only on a paid plan":

```ts illustration
createBillingFoundationFeature({
  baseUrl,
  authorizeOneOffCheckout: async (ctx, { tenantId, priceId }) => {
    const tier = await readTier(ctx, tenantId);
    if (tier === "free") {
      return { allowed: false, reason: "pack_needs_paid_plan", i18nKey: "billing-app:errors.packNeedsPaidPlan" };
    }
    return { allowed: true };
  },
});
```

It runs after the `oneOffPriceIds` check and before any provider call. A rejection becomes a 422 with `reason` as the error code and `i18nKey` as the message.

A paid pack arrives as `payment-received` (`PAYMENT_RECEIVED_EVENT_QN`) with `priceId` and `quantity`. Multiply the credits by `quantity`; an absent value means 1. Set the quantity limits of pack prices in Paddle on purpose. The pack size can live in Paddle too: `custom_data.credits` on the price or product arrives as `ProviderPrice.metadata.credits`.

```ts illustration
r.job({
  name: "credits:grant",
  trigger: { on: PAYMENT_RECEIVED_EVENT_QN },
  handler: async (payload, ctx) => {
    const credits = CREDITS_PER_PRICE[payload.priceId] * (payload.quantity ?? 1);
    await grantCredits(ctx, credits);
  },
});
```

## Caps without a limit

`cap-overview` shows a card per cap with usage, limit and a progress bar. For a cap whose limit should stay private, or a pure usage meter, set `showLimit: false`:

![Plans and caps: Notes 12 of 10, Tags 4 of 5, Seats 2 of 5, and API calls and Templates with a plain counter](/screenshots/billing/cap-overview-show-limit.png)

```ts illustration
{ id: "templates", label: "app:caps.templates", usage: countTemplates, limit: () => null, showLimit: false }
```

The card then shows the counter only. The limit is not sent to the client at all; enforcement stays with `cap-counter`. To show selected caps on a dashboard, use the cap cards panel with `capKeys`; see the screen layout reference.

## Coming from Dodo

`subscription-dodo` was removed after 0.393.0. Replace `createSubscriptionDodoFeature` with `createSubscriptionPaddleFeature` (or `billing.dodo` with `billing.paddle`), the `DODO_PAYMENTS_*` env vars with the Paddle ones, and create the prices again in the Paddle catalog. Subscription prices need quantity minimum and maximum 1. Existing Dodo subscriptions are not migrated; a subscription stays with the provider stored on it.
