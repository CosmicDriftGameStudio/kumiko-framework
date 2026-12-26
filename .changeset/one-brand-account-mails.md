---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Mails about an account now come in the operator's brand, and their footer says in one plain sentence why they come. `platformBrand` takes an optional https `logoUrl`, and `createRendererMailHtmlFeature` takes an optional `defaultAccentColor` for mails and mail pages whose brand stores no color. Notifications of kind `security` default to `sender: "platform"` unless their audience is `address`, in apps whose mail renderer has a `platformBrand` (apps without one keep the administration's look); templates a tenant overrode for such a mail no longer apply. In those apps the mails `lifecycle-mails` sends render as platform mails too (delivery, consent and unsubscribe unchanged). `composeRendererStack` takes `mailDefaultAccentColor`. Mails nobody can switch off now link the notification settings. The helpdesk contact form no longer requires a name; without one the request shows the email address.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Account mails wear the operator brand and explain why they come
detail: Set platformBrand.logoUrl and defaultAccentColor on the mail renderer. With a platformBrand, security notifications without a sender now render as platform mails; set sender "tenant" to keep the old look.
-->
