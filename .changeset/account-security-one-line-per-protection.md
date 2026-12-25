---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Account & Security shows one line per protection with its state and one button; the form opens below on demand. Dashboard panels take an optional `collapsed` for this. `createAccountSecurityFeature` takes an optional `passwordChange` that adds a password row. Links to account security in mails no longer double a slash.

Existing options: `chromeless` and `fallback` only decide how an embedded screen is framed or replaced, none folds it away; `collapsible-section` is a web widget inside a screen that a declared dashboard cannot reach. `authMfa` and `authPasskey` pass a feature instance, but apps composing with `composeAuthStack` have no auth-email-password instance to pass, so the password row is a flag.

<!-- kumiko-changes
feature: account-security
type: improvement
title: One line per protection with state and one button, password change included on request
detail: Pass accountSecurity passwordChange true where auth-email-password offers password login.
-->
