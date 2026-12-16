---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Creating a token no longer asks for a password or a code in its own form. The server refuses `create` unless the caller signed in within the last five minutes; the browser then opens the normal sign-in and repeats the write.

<!-- kumiko-changes
feature: personal-access-tokens
type: breaking
title: Creating a token needs a sign-in from the last five minutes, no password or code
detail: `personal-access-tokens:write:create` takes no `currentPassword`, `mfaCode`, `emailRequestId` or `emailCode` any more. A caller whose sign-in is older than five minutes, or has no sign-in time, is refused with `fresh_sign_in_required` and no token is created; a token cannot create a token. The `mfaVerifier` option of `createPersonalAccessTokensFeature` and the boot check `personal-access-tokens/mfa-verifier-missing` are gone.
affects: createPersonalAccessTokensFeature, mfaVerifier, currentPassword, PatMfaVerifyResult
migration: Delete `mfaVerifier` from `createPersonalAccessTokensFeature`; the type `PatMfaVerifyResult` is gone with it. Callers of `create` (clients, scripts, tests) drop `currentPassword` and `mfaCode`; they sign in again when the server answers `fresh_sign_in_required`, tests set `signedInAt` to the current time on the actor.
-->

<!-- kumiko-changes
feature: personal-access-tokens
type: improvement
title: Clearer create-token form
detail: The form states what the token is for, what it may read (and that it cannot change anything) and shows a concrete validity in days (new query `create-form` with the start value). Scopes can carry a `description`. After creating an MCP token the form shows the address for the AI tool with its own copy button, and every token shows until when it is valid. The token menu entries are called "My tokens", "All tokens" and "Token log". Apps with their own translations add the new `pat.create.*` and `pat.created.*` keys; the scope option label no longer ends in "(read)" for read-only scopes and "(read & write)" became "(read and change)".
-->
