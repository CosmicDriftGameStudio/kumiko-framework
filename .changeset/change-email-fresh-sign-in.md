---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

A new email address applies only after the person opens the link mailed to it; until then the old one stays in use. Changing it no longer asks for the password in its own field: the server refuses `change-email` unless the caller signed in within the last five minutes, and the browser then opens the normal sign-in, second factor included, and repeats the write.

<!-- kumiko-changes
feature: user-profile
type: breaking
title: A new email address applies only after the link mailed to it is opened
detail: `user-profile:write:change-email` no longer writes the address. It mails a one-time link to the new address (`auth-email-password:write:request-email-change`, system-only) and answers `{ kind: "email-change-requested" }`. Opening the link on the existing `/verify-email` page sets the address, marks it confirmed and tells the old address by mail. Before, the address changed at once, so whoever owned a mistyped address could sign in to the account by email link or code, which also removed its password, authenticator and passkeys. The link is void when a newer change is requested, the password or another sign-in factor changes, the address changes another way, somebody else takes the new address, or it expires (`emailVerification.tokenTtlMinutes`, default 24 hours). An app without the `emailVerification` option of `auth-email-password` hides the section and refuses the write with `email_change_unavailable`.
affects: change-email, emailVerification, profile.email.success
migration: To keep offering the change, pass `emailVerification` to `auth-email-password` and serve its page (`emailPasswordClient` already does at `/verify-email`). Use `mode: "off"` if unconfirmed accounts must still be able to sign in; the default `"strict"` refuses them. Reword own translations of `profile.email.success`: the address has not changed yet at that point. Tests that read the new address right after `change-email` open the mailed link first.
-->

<!-- kumiko-changes
feature: user-profile
type: breaking
title: Changing the email address needs a sign-in from the last five minutes, no password
detail: `user-profile:write:change-email` takes only `newEmail`. A caller whose sign-in is older than five minutes, or has no sign-in time, is refused with `fresh_sign_in_required` and nothing is mailed. Before, an account with a second factor could change its address with the password alone, and a user without a password could not change it at all. The password field `#profile-email-password` and the text `profile.email.currentPassword` are gone. The handler takes at most ten calls per user and hour.
affects: currentPassword, profile.email.currentPassword
migration: Callers of `change-email` (clients, scripts, tests) drop `currentPassword`; they sign in again when the server answers `fresh_sign_in_required`, tests set `signedInAt` to the current time on the actor. Delete own translations of `profile.email.currentPassword`.
-->
