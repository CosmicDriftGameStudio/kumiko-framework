---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

An admin reset of a second factor now also removes the passkeys of a member who belongs to no other tenant, and five account-security handlers are no longer visible to the AI assistant.

<!-- kumiko-changes
feature: auth-mfa
type: fix
title: admin reset of the second factor removes the passkeys of a member of this tenant only
detail: A passkey on the lost device would let someone sign in with the device PIN alone, without password and second factor. The reset asks the passkey provider through the new `adminResetCleanup` extension (declared by `user`, implemented by auth-passkey with two system handlers). Only when the member belongs to no other tenant, the passkeys are removed and the member is signed out of every tenant; a member of other tenants keeps the passkeys and the sessions elsewhere, because a tenant admin must not act across tenants. The provider checks this itself, so no caller can skip it. A member with only a removable passkey can be reset too; one with only a kept passkey gets `mfa_not_enabled`. The handler now answers `{ reset: true, passkeys: "none" | "removed" | "kept" }`; the mail, the reset screen and the screen texts say which case applied. Without auth-passkey mounted nothing changes.
-->

<!-- kumiko-changes
feature: auth-mfa
type: fix
title: five account-security handlers are hidden from the AI assistant
detail: auth-mfa disable, disable-email-confirm, enable-confirm and enable-email-confirm and auth-passkey delete now carry `agent: { expose: false, risk: "high" }`. Their start handlers and rename were already hidden; an assistant must neither weaken the sign-in of the person it acts for nor delete credentials. Apps that block them through `denyQns` can keep the entry. Sessions and personal access tokens are unchanged.
-->
