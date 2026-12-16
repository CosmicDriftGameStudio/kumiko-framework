---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Changing the own email address no longer asks for the password in its own field. The server refuses `change-email` unless the caller signed in within the last five minutes; the browser then opens the normal sign-in, second factor included, and repeats the write.

<!-- kumiko-changes
feature: user-profile
type: breaking
title: Changing the email address needs a sign-in from the last five minutes, no password
detail: `user-profile:write:change-email` takes only `newEmail`. A caller whose sign-in is older than five minutes, or has no sign-in time, is refused with `fresh_sign_in_required` and the address stays. Before, an account with a second factor could change its address with the password alone, and a user without a password could not change it at all. The password field `#profile-email-password` and the text `profile.email.currentPassword` are gone.
affects: currentPassword, profile.email.currentPassword
migration: Callers of `change-email` (clients, scripts, tests) drop `currentPassword`; they sign in again when the server answers `fresh_sign_in_required`, tests set `signedInAt` to the current time on the actor. Delete own translations of `profile.email.currentPassword`. With `emailVerification.mode: "strict"` a password sign-in is refused until the new address is confirmed, so a mistyped address can be corrected only within five minutes of the last sign-in. In an app with sign-in by e-mail code, a code sign-in to the new address before it is confirmed removes password, authenticator and passkeys, as for any account whose address was never confirmed; users without a password can now reach that state too.
-->
