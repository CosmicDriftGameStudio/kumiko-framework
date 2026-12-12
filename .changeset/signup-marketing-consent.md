---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Self-signup can offer an unticked, voluntary "tips and offers by email" checkbox; a tick is recorded as a provable event and opts the new user in after the address is confirmed.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Optional marketing consent checkbox at self-signup
detail: The new signupConsent option adds an unticked checkbox on the web and native sign-up. After the address is confirmed, a tick stores a signup-marketing-consent-given event in the new tenant's stream with the source and the label key, notification types and UI locale as they were when the user signed up, and opts the user in for those types; the activation mail names the consent.
migration: runProdApp and runDevApp take it as auth.signupConsent. Only apps that turn on signupConsent: every type in signupConsent.notificationTypes must be a registered notification with requiresOptIn: true and unsubscribe: true, otherwise boot stops (rule auth-email-password/signup-consent-notification-types).
-->
