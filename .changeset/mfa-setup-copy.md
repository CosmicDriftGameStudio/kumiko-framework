---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The authenticator key and the recovery codes have a copy button.

<!-- kumiko-changes
feature: auth-mfa
type: fix
title: Copy buttons for the authenticator key and the recovery codes
detail: Someone who sets up the second step on their phone cannot scan the QR code shown on that same phone, and had to select the key by hand. The setup screen now offers a copy button below the key and below the recovery codes; the screen with regenerated codes has one too.
migration: None. An app with its own locale bundle adds `auth.mfa.enable.copyKey` and `auth.mfa.enable.copyRecoveryCodes`.
-->
