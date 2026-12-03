---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
"@cosmicdrift/kumiko-locale-es": patch
---

The admin reset, the tenant policy and the reset mail of auth-mfa use the same term as the rest of the feature: "two-step verification".

<!-- kumiko-changes
feature: auth-mfa
type: fix
title: Admin reset, tenant policy and reset mail say "two-step verification"
detail: The admin reset screen, its messages, the tenant policy and the reset mail used "two-factor authentication" or "second factor" while the rest of the feature says "two-step verification". They now use that term in every language. The nav entry and the screen title of the tenant policy now carry the same name. The English account button ("Manage two-step verification") and the code field of the access token form follow. Screen titles, the nav entry and the account button change their text: an e2e test that selects by heading or button text needs the new wording.
-->
