---
status: reference
verified: 2026-10-26
evidence: "kumiko-framework#3468 (consent gate, consent and cancel dialogs, termination handlers, § 312k pages), #3493 (platform termination scope), #3515 (layout around termination pages); packages/bundled-features/src/billing-foundation/{consumer-protection,web}; samples/apps/use-all-bundled/e2e-billing-gallery; provider texts, several providers and in-app plan switch: packages/bundled-features/src/{billing-foundation,subscription-paddle}"
---

# Billing consumer protection: consent, cancel and termination

If you sell to consumers in the EU, your checkout can record consent, and customers can cancel or terminate.

Turn it on with the `consumerProtection` option of `createBillingFoundationFeature` (your billing setup). Inside it you set your terms, mail address and legal pages:

```ts illustration source="samples/recipes/billing-consumer-protection/src/feature.ts#basics" {1}
termsTextBlock: "billing-terms",
vatNote: { de: "Preise inkl. USt.", en: "Prices include VAT." },
operatorEmail: "billing@example.com",
legalLinks: {
  terms: "/legal/terms",
  withdrawal: "/legal/withdrawal",
  privacy: "/legal/privacy",
},
```

Buyers then tick two consent boxes before checkout and get a contract confirmation mail. Logged-in admins get a cancel dialog, and there are public termination pages. The option requires `baseUrl` and the features `template-resolver`, `delivery`, `user` and `tenant`.

## Show the dialogs

Mount `BillingPlansPanel` from `@cosmicdrift/kumiko-bundled-features/billing-foundation/web`. It shows the consent and cancel dialogs itself.

## Add the public termination pages

In the options of `runProdApp`, add the second route. Both functions come from `@cosmicdrift/kumiko-bundled-features/billing-foundation`:

```ts illustration
extraRoutes: [createSubscriptionWebhookRoute(), ...createContractTerminationRoutes()],
```

They live at `/legal/kuendigen` (German) and `/legal/cancel` (English) and work without JavaScript.

## Sell through Paddle

A merchant of record such as Paddle is the contract partner. Say so with `providerTexts`:

```ts illustration source="samples/recipes/billing-consumer-protection/src/feature.ts#provider-texts"
providerTexts: {
  paddle: {
    checkoutNote: {
      de: "Vertragspartner ist Paddle.",
      en: "Your contract partner is Paddle.",
    },
    vatNote: { de: "Paddle weist die Umsatzsteuer aus.", en: "Paddle charges the VAT." },
  },
},
```

## Details

<details>
<summary>What the option does without and with it</summary>

`createBillingFoundationFeature` has an optional `consumerProtection` option for apps that sell to consumers in the EU. It adds a recorded consent before checkout, a contract confirmation mail, a cancel dialog for logged-in admins and public termination pages. Without the option none of this exists and billing behaves as before. The option requires `baseUrl` and the features `template-resolver`, `delivery`, `user` and `tenant`.

</details>

<a id="options"></a>

<details>
<summary>All options of consumerProtection</summary>

`ConsumerProtectionOptions`:

- `termsTextBlock`: slug of a `text-block` in `template-resolver`. It is read from the system tenant, so a tenant cannot shadow it. Its content hash is stored with every consent.
- `vatNote`: per-locale VAT note, at least `de` and `en`.
- `operatorEmail`: receives notices for withdrawals and extraordinary terminations.
- `legalLinks`: `{ terms, withdrawal, privacy, refund? }` for all locales, or one such set per locale (`de` and `en` both required). Values are root-relative paths or absolute https URLs. A set `refund` link is shown next to the others.
- `documentsAcknowledgement`: `true` adds a required first checkbox "documents read and accepted" (the terms, plus the refund policy when a `refund` link is set for the locale; the privacy policy stays a link only, since it is information and not something to agree to). Off by default. The text joins the `consentTextVersion` only when on, the consent payload then needs `documentsAcknowledged: true` (else 422 `consent_required`), and the recorded consent stores the flag.
- `terminationScope`: `"tenant-host"` (default) or `"platform"`. See below.
- `oneOffItemLabel(ctx, priceId)`: names the item of a one-off payment for the consent record and the confirmation mail. The key resolves through the registry i18n, so qualify it with the registering feature.
- `providerTexts`: texts per provider name, see below.

Locales other than `de` and `en` resolve to English.

</details>

<a id="texts-per-provider"></a>

<details>
<summary>Texts per provider and Paddle catalog settings</summary>

A merchant of record such as Paddle sells to the customer in its own name. The contract partner, the invoice and the VAT then come from the provider, and the customer has to read that before ordering. `providerTexts` sets this per provider name, as shown above.

In the Paddle catalog, create subscription prices with quantity minimum and maximum both 1. For one-off packs, set the quantity limits on purpose: the payment event carries `quantity`, and the app has to multiply the credits it grants by it. The Default Payment Link in the Paddle dashboard must point to `<APP_BASE_URL>/billing/paddle-checkout`.

- `checkoutNote` is the short line on the provider's card in the order dialog, for example who sells and who invoices. With only one offered provider it shows as a note under the price in the same dialog.
- `vatNote` replaces the global `vatNote` in the confirmation mail of a contract closed with this provider. The consent record stores the provider name, so the mail picks the text of the provider the customer actually ordered with.

Each text needs `de` and `en`. A provider without an entry uses the global texts.

</details>

<a id="consent-before-checkout"></a>

<details>
<summary>Consent before checkout: payload, error codes, records, plan switch</summary>

`start-plan-checkout` and `create-checkout-session` require a `consent` payload (`earlyPerformanceRequested`, `withdrawalLossAcknowledged`, `consentTextVersion`, `locale`) and reject unknown fields. The gate runs after the provider, price and subscription checks and before the provider call:

- A missing consent, or a flag that is not `true`, returns 422 `consent_required`.
- A `consentTextVersion` that is not current for the locale returns 422 `consent_text_outdated`. The client should reload the plans query to get the new texts.
- A terms block that cannot be resolved returns 422 `terms_unavailable`.

The first checkbox (`earlyPerformance`) names the compensation owed on withdrawal: the buyer asks for performance to start before the withdrawal period ends and pays a proportionate amount (Wertersatz) for the services provided up to a withdrawal. Changing a checkbox text changes `consentTextVersion`; superseded wordings stay in the code so stored versions still resolve.

After the provider accepted the checkout, the handler appends `checkout-consent-recorded` with the price, the provider, the text version, the terms hash and template version, the locale and the acting user. When a later subscription or payment event with the same `consentId` shows the contract is live, a job sends the contract confirmation mail once.

A plan switch is a new agreement too. Providers with a hosted switch page (Stripe) collect it there. Providers that switch through the API (Paddle) get a confirmation in the app instead: `plan-switch-preview` returns what is due now, the tax, any credit and the new recurring price, and `switch-plan` then takes the same `consent` payload as a checkout and runs the same gate before it calls the provider. The confirmation mail follows once the provider's webhook reports the switch.

</details>

<a id="billingplanspanel-dialogs"></a>

<details>
<summary>The three dialogs in detail</summary>

`BillingPlansPanel` from `@cosmicdrift/kumiko-bundled-features/billing-foundation/web` shows both dialogs itself when `billing-plans` returns `consumerProtection`. An app mounts the panel and gets them.

- `CheckoutConsentDialog` opens when a plan is ordered. It shows the plan, the price, links from `legalLinks` for the UI locale and two checkboxes with the consent texts. The order button stays disabled until both are ticked. On `consent_text_outdated` the dialog calls `onConsentTextOutdated`, which refetches the plans. The dialog, its props type and `CONSENT_TEXT_OUTDATED_CODE` are exported for apps that build their own checkout.
- `PlanSwitchConfirmDialog` opens when an existing subscriber switches plans at a provider without a hosted switch page. It shows the old and the new plan, the amount due now with its tax, a credit if there is one, the new recurring price and the same two checkboxes. The switch button stays disabled until both are ticked.
- The cancel-contract dialog opens from a button for users who may manage billing, and is hidden once a cancellation is scheduled. It has three steps: choose withdrawal or termination, choose ordinary or extraordinary (a reason is required for extraordinary), then confirm. The receipt shows the request id, the time received and the effective date.

</details>

<a id="several-providers"></a>

<details>
<summary>Several providers: webhooks, choice at checkout, existing subscriptions</summary>

An app can mount more than one subscription provider, for example `subscription-stripe` and `subscription-paddle`, or set both under `billing` in `runProdApp`. Every provider that exposes `priceToTier` serves the catalog, unless `catalog.providerName` pins one.

- Each provider has its own webhook URL. With the `runProdApp` `billing` option it is `/webhooks/subscription/<providerName>` (`/webhooks/subscription/stripe`, `/webhooks/subscription/paddle`); a hand-mounted `createSubscriptionWebhookRoute` defaults to `/api/subscription/webhook/<providerName>`. Register each URL in the provider's dashboard with that provider's signing secret.
- A provider is offered for new checkouts once the system admin has set its keys and switched `billingLive` on in the provider's config screen. A provider without `isBillingEnabled`, such as `subscription-mollie`, counts as offered as soon as it is mounted.
- With more than one offered provider the customer first picks a plan as before. The order dialog then shows one card per provider with its name and `checkoutNote`, and the price on each card when the prices differ. If a plan costs different amounts per provider, its plan card shows the lowest one with "from". `start-plan-checkout` then needs `providerName` and rejects a provider that is not offered. With one offered provider nothing changes for the customer.
- An existing subscription stays with the provider stored on it. Its prices, plan switch, portal, cancellation and sync all go to that provider, also after a second provider is switched on. A switch never moves a subscription to another provider. To change providers the customer cancels and orders again.

</details>

<a id="terminating-a-contract"></a>

<details>
<summary>How a termination is recorded and mailed</summary>

Two write handlers record a termination, and both end in a receipt mail to the declarant plus an operator notice for withdrawals and extraordinary terminations.

- `terminate-contract` (logged-in admin, same roles as purchase): the dialog's handler. Termination cancels at period end, withdrawal cancels immediately. The receipt goes to the caller's email.
- `request-contract-termination` (anonymous, rate limited): used by the public pages. It finds the contract by the declarant's email and answers every outcome the same, so the response does not show whether the email belongs to a customer. A matched request appends `contract-termination-declared`, and the job `cancel-on-public-termination-declared` then asks the provider for `cancel_at_period_end` and appends `contract-termination-requested`. A public withdrawal makes no provider call. In tests, wait for the job with `drainJobs`.

</details>

<a id="public-pages"></a>

<details>
<summary>Public pages: paths, layout, form fields, tenant handling</summary>

`createContractTerminationRoutes(options?)` returns the anonymous routes for the German page (`/legal/kuendigen`) and the English page (`/legal/cancel`). The flow is form, review, confirm, without JavaScript. Pass them in `extraRoutes`.

- `paths` overrides the path per locale.
- `wrapLayout` puts the app layout around every page (form, review, result, 429, error). It gets the HTML body and `alternates`, a locale-to-path map for a language switch built from plain links. The headers stay with the framework: the CSP has `script-src 'none'` and `frame-ancestors 'none'`, so a layout must work without JavaScript. The body sits in `<div data-kumiko-page="contract-termination" data-kumiko-page-step="...">` with `data-kumiko-*` hooks. `data-kumiko-page-step` is one of `form`, `review`, `result`, `rate-limited`, `revoke-confirm` or `revoke-result`, so a layout can show something on some steps only without matching page text.
- The form has an optional `contractReference` field (max 200) for customers with several contracts. It shows on the review page and in the operator mail, never in the receipt, which carries no free text. The receipt of a matched ordinary termination lists the contract end date, the end of the running billing period.
- The trailing-slash form of each path answers 301 to the configured path for GET and HEAD.
- The confirm POST re-enters `/api/write` and forwards `Host`, `X-Forwarded-Host`, `X-Forwarded-Proto`, `X-Tenant` and the `kumiko_tenant` cookie, so a host-based `tenantResolver` finds the same tenant. The session cookie, `Authorization` and `X-Forwarded-For` are not forwarded.

With `terminationScope: "platform"` the handler also runs on a host that resolves no tenant (a platform apex). It records on the matched tenant's subscription stream.

</details>
