---
status: reference
verified: 2026-12-30
evidence: "packages/bundled-features/src/subscription-paddle/feature.ts, constants.ts, plan-switch-methods.ts; packages/server-runtime/src/boot-options/billing-option.ts; packages/bundled-features/src/billing-foundation/types.ts, events.ts, one-off-checkout-gate.ts, plan-catalog.ts; packages/bundled-features/src/cap-overview/types.ts, handlers/caps-usage.query.ts; samples/apps/use-all-bundled/e2e-billing-docs/billing-docs.screenshots.spec.ts; packages/renderer/src/web/widgets/plan-card.tsx; packages/bundled-features/src/billing-foundation/web/billing-plans-panel.tsx"
---

# Billing: plans, Paddle, one-off packs and the plan switch

Your app can sell subscriptions: customers see plan cards, pay at Stripe or Paddle and get the plan.

Five steps and a local test. This excerpt of `src/billing.ts` names your Stripe price ([whole file](#billing-file)):

```ts illustration source="samples/recipes/compose-stacks/src/billing.ts#price" {2}
export const billing: RunProdAppOptions["billing"] = {
  stripe: { priceToTier: { price_pro_monthly: "pro" } }, // your price id from Stripe
  defaultTier: "free",
};
```

## Add it to your app

This adds Stripe to an app from the [Quickstart](/en/quickstart/quickstart/).

1. Create `src/billing.ts`. Copy the [whole file](#billing-file). Besides the price, you change the limits of each plan:

```ts illustration source="samples/recipes/compose-stacks/src/billing.ts#limits"
const TIER_CAPS = { free: { seats: 1 }, pro: { seats: 25 } };
type Tier = keyof typeof TIER_CAPS;

// Reads the plan that a purchase stored.
const { resolveTier } = createTierResolver<Tier, { seats: number }>({
  capsForTier: (tier) => TIER_CAPS[tier],
  isTierName: (value): value is Tier => value in TIER_CAPS,
  defaultTier: "free",
});
```

<a id="billing-file"></a>

<details>
<summary>The full file src/billing.ts: price, plan limits and plan cards</summary>

```ts illustration source="samples/recipes/compose-stacks/src/billing.ts#billing"
import { aiAgentTenantDataFeature } from "@cosmicdrift/kumiko-ai-agent";
import { aiFoundationTenantDataFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { aiProviderOpenAICompatTenantDataFeature } from "@cosmicdrift/kumiko-ai-provider-openai-compat";
import { createFilesTenantDataFeature } from "@cosmicdrift/kumiko-bundled-features/files-tenant-data";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createTierResolver } from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import { composeSaasStack } from "@cosmicdrift/kumiko-dev-server/compose-stacks";
import { promptStoreTenantDataFeature } from "@cosmicdrift/kumiko-prompt-store";
import type { RunProdAppOptions } from "@cosmicdrift/kumiko-server-runtime";

const TIER_CAPS = { free: { seats: 1 }, pro: { seats: 25 } };
type Tier = keyof typeof TIER_CAPS;

// Reads the plan that a purchase stored.
const { resolveTier } = createTierResolver<Tier, { seats: number }>({
  capsForTier: (tier) => TIER_CAPS[tier],
  isTierName: (value): value is Tier => value in TIER_CAPS,
  defaultTier: "free",
});

export const billingFeatures = [
  ...composeSaasStack({
    billing: "stripe",
    tiers: {
      defaultTier: "free",
      tierMap: {
        free: { features: [], caps: TIER_CAPS.free },
        pro: { features: [], caps: TIER_CAPS.pro },
      },
    },
    billingFoundation: {
      baseUrl: "http://localhost:4173", // in production the public address of your app
      catalog: {
        plans: ["pro"],
        tierLabelKey: (tier) => `plan.${tier}.label`,
        benefits: (tier) => [{ labelKey: `plan.${tier}.benefit.core` }],
        resolveCurrentTier: (db) => resolveTier(db),
        viewRoles: ["TenantAdmin"],
        successPath: "/billing-plans",
        cancelPath: "/billing-plans",
      },
    },
  }),
  // Billing needs tenant-lifecycle, which deletes the data of a closed tenant.
  createTenantLifecycleFeature(),
  // They tell it how to delete the data of features a new app already has.
  aiFoundationTenantDataFeature,
  aiAgentTenantDataFeature,
  aiProviderOpenAICompatTenantDataFeature,
  promptStoreTenantDataFeature,
  createFilesTenantDataFeature(),
];

export const billing: RunProdAppOptions["billing"] = {
  stripe: { priceToTier: { price_pro_monthly: "pro" } }, // your price id from Stripe
  defaultTier: "free",
};
```

</details>

In the file, `successPath` and `cancelPath` say where Stripe sends the customer back. If your app uses workspaces, set both to `/<workspace>/billing-plans`.

2. Create `src/features/plans/feature.ts`. Copy the [whole file](#plans-file). It adds the menu entry and its texts:

```ts illustration source="samples/recipes/compose-stacks/src/plans-feature.ts#nav"
r.nav({
  id: "plans",
  label: "plans:nav.plans",
  screen: "billing-foundation:screen:billing-plans",
  access: { roles: ["TenantAdmin"] },
});
```

<a id="plans-file"></a>

<details>
<summary>The full file src/features/plans/feature.ts</summary>

   ```ts illustration source="samples/recipes/compose-stacks/src/plans-feature.ts#plans-feature"
   import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";

   export const plansFeature = defineFeature("plans", (r) => {
     r.requires({ features: ["billing-foundation"] });
     r.nav({
       id: "plans",
       label: "plans:nav.plans",
       screen: "billing-foundation:screen:billing-plans",
       access: { roles: ["TenantAdmin"] },
     });
     r.translations({
       keys: {
         "plans:nav.plans": { en: "Plans" },
         "plan.free.label": { en: "Free" },
         "plan.free.benefit.core": { en: "1 seat" },
         "plan.pro.label": { en: "Pro" },
         "plan.pro.benefit.core": { en: "25 seats" },
       },
     });
   });
   ```

</details>

3. Add both to `APP_FEATURES` in `src/run-config.ts`:

   ```ts illustration
   // src/run-config.ts
   import { billingFeatures } from "./billing";
   import { plansFeature } from "./features/plans/feature";

   export const APP_FEATURES = [
     // keep the features that are already listed here
     ...billingFeatures,
     plansFeature,
   ] as const;
   ```

4. Pass `billing` in `bin/server.ts` and `bin/main.ts`. This adds Stripe and its webhook route (the address Stripe reports payments to). For the local test, also give the login the role `SystemAdmin` in `bin/server.ts`:

   ```ts illustration {6,10}
   // bin/server.ts (bin/main.ts takes billing the same way, in runProdApp)
   import { billing } from "../src/billing";

   await runDevApp({
     // keep your existing options here
     billing,
     auth: {
       admin: {
         // keep email, password, displayName and memberships
         globalRoles: ["SystemAdmin"],
       },
     },
   });
   ```

   The role is set only when the account is created. If you started the app before, the role is missing: reset the local database with `docker compose down -v`, then `docker compose up -d --wait`. **This deletes your local data.**

5. Add `billingFoundationClient()` from `@cosmicdrift/kumiko-bundled-features/billing-foundation/web` to `clientFeatures` in `src/client.tsx`.

## Test locally

You need a Stripe account in test mode and the [Stripe CLI](https://docs.stripe.com/stripe-cli).

1. Create a product with one active recurring price. Put its id in place of `price_pro_monthly`.
2. Forward Stripe's webhooks, then start the app in a second terminal with the `whsec_...` secret it prints:

```bash
stripe listen --forward-to localhost:4173/webhooks/subscription/stripe
```

```bash
STRIPE_API_KEY=sk_test_... STRIPE_WEBHOOK_SECRET=whsec_... bun dev
```

3. Sign in. Open **Stripe** under **Platform**, set **Live billing** to **On** and save. It is the on/off switch for selling, with test keys too. Leave the two key fields empty.
4. Open **Plans**, choose Pro and pay with the test card `4242 4242 4242 4242`.

The plans screen then shows Pro as your plan. Reload if it still shows the old one.

## Go live with Stripe

Set `baseUrl`, add the webhook in Stripe, enter the keys and turn **Live billing** on. Billing has its own tables: generate and apply a migration first.

## Sell something else

| I want | Read |
| --- | --- |
| Paddle to handle invoices and VAT | [Paddle](#paddle) |
| Seats or add-ons | [quantity positions](#quantity-positions-stripe) |
| Credit packs sold once | [one-off packs](#one-off-packs) |
| To sell to consumers in the EU | [Billing consumer protection](billing-consumer-protection.md) |

## Details

<a id="providers-and-what-they-support"></a>

<details>
<summary>Payment providers: Stripe, Paddle and Mollie, and what each supports</summary>

The `billing` option takes Stripe or Paddle; Mollie is mounted as a feature with `createSubscriptionMollieFeature`.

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

</details>

<details>
<summary>Local test in full, and what to do when it does not work</summary>

If your app uses workspaces, `successPath` and `cancelPath` are `/<workspace>/billing-plans`.

1. Create a product with one active recurring price in Stripe test mode. Put its id in place of `price_pro_monthly`. A plan with no active price, or more than one, shows no price and cannot be bought.
2. Forward Stripe's webhooks to your app:

   ```bash
   stripe listen --forward-to localhost:4173/webhooks/subscription/stripe
   ```

3. In a second terminal, start the app with your test key and the `whsec_...` secret that `stripe listen` prints:

   ```bash
   STRIPE_API_KEY=sk_test_... STRIPE_WEBHOOK_SECRET=whsec_... bun dev
   ```

4. Sign in with the account that `bun dev` prints. Open **Stripe** in the menu under **Platform**, set **Live billing** to **On** and save. It is off by default and also needed with test keys. Leave the two key fields empty: saved values win over the variables from step 3.
5. Open **Plans** and choose Pro. Pay with Stripe's test card `4242 4242 4242 4242`, any future expiry date and any CVC.

It worked when the plans screen shows Pro as your current plan. The webhook sets the plan, so reload the page if it still shows the old one. `stripe listen` shows each forwarded event and the answer of your app.

If it does not work:

| What you see | What to do |
| --- | --- |
| No **Stripe** in the menu | The account has no `SystemAdmin` role. Reset the local database, see step 3 of [Add it to your app](#add-it-to-your-app). |
| "Booking and switching plans is not possible right now." | **Live billing** is off. |
| Pro has no price or cannot be bought | The id in `priceToTier` does not belong to one active recurring price of this Stripe account. |
| `stripe listen` shows 401 | The `whsec_...` secret is not the one that this `stripe listen` printed. |

</details>

<details>
<summary>Go live: every step</summary>

- Set `baseUrl` in `src/billing.ts` to the public address of your app.
- Billing brings its own tables. `bun dev` creates them by itself. For production, run `bunx kumiko-schema generate add-billing`, commit the migration and [apply it with the new image](/en/platform/update-production-install/#update-a-solo-install).
- In the Stripe dashboard, add the webhook endpoint `https://<your-host>/webhooks/subscription/stripe`.
- A `SystemAdmin` enters the API key (`sk_...` or `rk_...`) and the webhook signing secret (`whsec_...`) in the Stripe settings of the running app. Both are stored encrypted. `STRIPE_API_KEY` and `STRIPE_WEBHOOK_SECRET` in the environment work as a fallback.
- Turn **Live billing** on when you want to sell. You can deploy before that.

[Plans and Stripe checkout](/en/show-pony/15-plans-and-stripe/) shows billing in a complete app.

</details>

<a id="paddle"></a>

<details>
<summary>Paddle: setup, keys, webhooks</summary>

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
| `billingLive` | **Live billing**, the master switch; without it a checkout fails with `feature_disabled` |
| Webhook URL | `/webhooks/subscription/paddle` |
| Default Payment Link (Paddle dashboard) | `<APP_BASE_URL>/billing/paddle-checkout`; the feature serves this page itself |

All of them are runtime config, so keys rotate and production goes live without a redeploy. Paddle.js can send any `customData` from the browser, so a webhook counts only for a checkout the server opened itself: billing-foundation records every checkout in a ledger and ignores payments and new subscriptions for transactions it does not list.

</details>

<a id="plan-cards"></a>

<a id="blocked-plans"></a>

<details>
<summary>Plan cards: price note, contact card, plans a customer cannot take yet</summary>

![Plan cards Free, Starter at 9 euros and Pro at 19 euros per month, each with the note plus VAT, and an Enterprise contact card](/screenshots/billing/plan-cards-price-note.png)

`catalog.priceNoteKey` puts a small note under every price. Use it when the catalog prices are net:

```ts illustration
createBillingFoundationFeature({
  baseUrl,
  catalog: {
    successPath: "/billing?checkout=success",
    cancelPath: "/billing",
    // plans, tierLabelKey, ... as in `src/billing.ts` above
    priceNoteKey: "billing-app:plan.price-note", // { en: "plus VAT", de: "zzgl. USt." }
    contact: enterpriseContactCard,
  },
});
```

The key belongs to the app's i18n. Without it the cards show no note.

**Blocked plans**

A plan the tenant cannot take yet carries `blockedReasons`, a list of ready-made text. The card lists the reasons and disables its button. `catalog.fit` fills them from the stock caps the app already declares for its write guards. `defineBillingPlanFit` returns a function from tier to its limit checks:

```ts illustration
createBillingFoundationFeature({
  baseUrl,
  catalog: {
    // plans, tierLabelKey, ... as in `src/billing.ts` above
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

</details>

<a id="plan-switch-with-gross-amounts"></a>

<details>
<summary>Plan switch with amounts including tax</summary>

With Paddle the switch happens in the app. Before the customer confirms, `plan-switch-preview` asks Paddle for the proration:

![Confirm plan switch dialog: due now 6.67 euros including 1.06 euros VAT, credit 3.33 euros, new recurring price 23.68 euros per month including 3.78 euros VAT](/screenshots/billing/plan-switch-gross.png)

The dialog shows the amount due now with its tax, the credit for the unused time and the new recurring price as Paddle will charge it, tax included. The preview carries `amountDueNow`, `tax`, `credit`, `recurringAmount` and `recurringTax`, all in the smallest currency unit; a provider without a tax figure reports `null` and the dialog leaves the tax part out. The switch becomes active when Paddle's `subscription.updated` webhook arrives.

</details>

<a id="quantity-positions-stripe"></a>

<details>
<summary>Quantity positions: charge per seat or unit (Stripe)</summary>

A subscription can hold more than the plan price, for example seats or add-ons. Mount `subscription-stripe` with `quantityPriceIds` (the prices allowed as quantity positions, kept out of `priceToTier`). The webhook and the sync job project every item into `SubscriptionView.items` (`{ priceId, quantity }`); the tier follows the plan position only.

- Checkout: `create-checkout-session` takes `lineItems: [{ priceId, quantity }]` next to the plan price and `automaticTax: true` (Stripe Tax with tax-id collection, prices net).
- Change later: call `setSubscriptionQuantities(ctx, { quantities })` from your own write handler, which owns the access rule. A missing price is added, a different quantity changed, `0` removes the position; Stripe prorates (`create_prorations`) and the projection follows through the webhook. A price outside `quantityPriceIds` is refused with `422 quantity_price_not_allowed`. A handler in a feature with `r.systemScope()` can pass `tenantId` to set another tenant's subscription (for example a SystemAdmin support booking); its access rule decides who may do that, and any other handler throws on a foreign `tenantId`. `runProdApp` takes the prices as `billing.stripe.quantityPriceIds`.
- Declare instead of call: pass `desiredQuantities: async (ctx) => [{ priceId, quantity }]` to `createBillingFoundationFeature` and the foundation does the rest. It sets the positions when a subscription becomes active (`subscription-created`, or a `subscription-updated` that moves the status to `active` or `trialing` from another one, such as `incomplete` after 3DS or `past_due` after a payment problem) and compares them every day, in its own maintenance job, with the provider state stored by the status sync. Only differing positions are sent; equal quantities cause no provider call. A difference found in the daily run is logged as a warning (tenant, price, desired, actual) and corrected. Each tenant runs on its own with retries, so one failing account blocks no other. Name every quantity price your app uses, with `0` when it has none: only named positions are touched, so a surplus position at the provider that you do not name is never corrected. An update that only changes quantities does not trigger a comparison, so a handler that calls `setSubscriptionQuantities` inside its own transaction is not overwritten by its own echo; the daily run corrects drift. Without `desiredQuantities` nothing changes. A provider without `setQuantities`, billing that is not live, or a price outside `quantityPriceIds` is not retried: the run ends with `applied: false` (the last case also logs a warning).
- A plan switch swaps only the plan position. Mollie and Paddle do not implement quantity positions. On Stripe, a subscription with several positions cannot switch plans online: `switch-plan` rejects it with `billing-foundation.errors.planSwitchWithQuantities` and the customer has to go through support.

</details>

<a id="one-off-packs"></a>

<details>
<summary>One-off packs: who may buy and how to grant the credits</summary>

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

</details>

<a id="caps-without-a-limit"></a>

<details>
<summary>Usage cards that hide the limit</summary>

`cap-overview` shows a card per cap with usage, limit and a progress bar. For a cap whose limit should stay private, or a pure usage meter, set `showLimit: false`:

![Plans and caps: Notes 12 of 10, Tags 4 of 5, Seats 2 of 5, and API calls and Templates with a plain counter](/screenshots/billing/cap-overview-show-limit.png)

```ts illustration
{ id: "templates", label: "app:caps.templates", usage: countTemplates, limit: () => null, showLimit: false }
```

The card then shows the counter only. The limit is not sent to the client at all; enforcement stays with `cap-counter`. To show selected caps on a dashboard, use the cap cards panel with `capKeys`; see the screen layout reference.

</details>

<a id="coming-from-dodo"></a>

<details>
<summary>Coming from Dodo</summary>

`subscription-dodo` was removed after 0.393.0. Replace `createSubscriptionDodoFeature` with `createSubscriptionPaddleFeature` (or `billing.dodo` with `billing.paddle`), the `DODO_PAYMENTS_*` env vars with the Paddle ones, and create the prices again in the Paddle catalog. Subscription prices need quantity minimum and maximum 1. Existing Dodo subscriptions are not migrated; a subscription stays with the provider stored on it.

</details>
