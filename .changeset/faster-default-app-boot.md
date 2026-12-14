---
"@cosmicdrift/kumiko-server-runtime": minor
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

A new app boots about 20 % faster because the boot path no longer loads the payment provider clients it does not use.

<!-- kumiko-changes
feature: server-runtime
type: breaking
title: resolveBillingOption is imported from its own path
detail: The boot options of `runProdApp` import only the narrow constants and env schemas of billing-foundation, subscription-stripe and subscription-paddle, and load the billing wiring only when `billing` is set. `resolveBillingOption` is no longer exported from the package index of `@cosmicdrift/kumiko-server-runtime`, because that export pulled the Stripe SDK and the provider features into every boot. The type `BillingBootOption` stays in the index. New narrow exports in bundled-features: `billing-foundation/web/constants`, `subscription-stripe/constants`, `subscription-stripe/env` and `subscription-paddle/constants`.
affects: resolveBillingOption
migration: Tests that mount the billing wiring import `resolveBillingOption` from `@cosmicdrift/kumiko-server-runtime/boot-options/billing` instead of `@cosmicdrift/kumiko-server-runtime`.
-->

<!-- kumiko-changes
feature: dev-server
type: improvement
title: composeSecurityStack has its own import path
detail: `composeSecurityStack` and `withBootRequires` live in `@cosmicdrift/kumiko-dev-server/compose-security-stack`, so an app that mounts only the security baseline does not load every other preset (Mollie client, billing, user data rights). `compose-stacks` re-exports `composeSecurityStack` and `SecurityStackOptions`; `withBootRequires` is new public API on the narrow path. Apps created with `bun create kumiko-app` import the new path; a cold dry-run boot of the default scaffold went from about 740 ms to about 600 ms on a developer machine.
migration: None. Existing apps can switch the import of `composeSecurityStack` to `@cosmicdrift/kumiko-dev-server/compose-security-stack` to get the faster boot.
-->
