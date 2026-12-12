---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

An admin reset of a member's second factor now also removes the member's passkeys, and five account-security handlers are no longer visible to the AI assistant.

<!-- kumiko-changes
feature: auth-mfa
type: fix
title: admin reset of the second factor also removes the member's passkeys
detail: A passkey on the lost device would let someone sign in with the device PIN alone, without password and second factor. The reset now counts the member's passkeys through the new `adminResetCleanup` extension (declared by `user`, implemented by auth-passkey); when there are any, it removes them and signs the member out of every tenant, as a passkey change does. A member with only a passkey can be reset too. Without auth-passkey mounted nothing changes. The mail and the reset screen say that passkeys are removed too.
-->

<!-- kumiko-changes
feature: auth-mfa
type: fix
title: five account-security handlers are hidden from the AI assistant
detail: auth-mfa disable, disable-email-confirm, enable-confirm and enable-email-confirm and auth-passkey delete now carry `agent: { expose: false, risk: "high" }`. Their start handlers and rename were already hidden; an assistant must neither weaken the sign-in of the person it acts for nor delete credentials. Apps that block them through `denyQns` can keep the entry. Sessions and personal access tokens are unchanged.
-->
