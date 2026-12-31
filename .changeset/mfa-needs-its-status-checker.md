---
"@cosmicdrift/kumiko-bundled-features": minor
---

An app that mounts auth-mfa next to auth-email-password without mfaStatusChecker no longer starts.

<!-- kumiko-changes
feature: auth-email-password
type: breaking
title: A second factor that is never asked for stops the start
detail: With auth-mfa and auth-email-password mounted by hand and no mfaStatusChecker, users could set up a second factor, but sign-in never asked for it. The app now refuses to start and names the missing option. Apps that use composeFeatures or runProdApp are wired already. The rule replaces auth-email-password/login-link-without-mfa-checker, which covered the sign-in link only.
affects: createAuthEmailPasswordFeature
migration: An app that calls createAuthEmailPasswordFeature itself next to auth-mfa passes mfaStatusChecker: mfaStatusCheckerFromFeature(mfaFeature) to it. Apps on composeFeatures with includeBundled, runProdApp or runDevApp change nothing.
-->
