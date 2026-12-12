---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Clearer wording on the account security screens: which block turns on which second factor, what a passkey does and what happens next, and a hint on the sign-in page. A reveal can now carry a neutral `hint` shown as an info banner instead of the warning, and reveal headings are section-sized.

<!-- kumiko-changes
feature: auth-mfa
type: fix
title: clearer texts for second factor, passkeys and the sign-in hint
detail: The authenticator app and e-mail code blocks say what they turn on, the passkey section says a passkey needs no extra code, the add form explains the name and what the device asks next, and the sign-in hint tells users without a passkey where to create one. A secretMint reveal accepts `hint` (info banner, replaces the warning) and its heading is section-sized. Two new keys, auth.passkey.add.nameHelp and auth.passkey.add.nextHint, in all bundled languages.
-->
