---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The "Create token" form explains itself and also checks an e-mailed second-factor code.

<!-- kumiko-changes
feature: personal-access-tokens
type: improvement
title: Clearer create-token form, e-mailed second-factor code, boot check for the verifier
detail: The form states what the token is for, what it may read (and that it cannot change anything), asks for a concrete validity in days and shows the code field only when the account needs one. Accounts whose second factor is the e-mail code get a "Send code" button (new handler `create-code-request`, new query `create-form`); `create` accepts `emailRequestId` and `emailCode`. Scopes can carry a `description`. New boot check `personal-access-tokens/mfa-verifier-missing` fails when auth-mfa is mounted but `createPersonalAccessTokensFeature` got no `mfaVerifier`, which used to let tokens be created without the second factor.
migration: When auth-mfa is mounted, pass `mfaVerifier: mfaVerifierFromFeature(authMfa)` to `createPersonalAccessTokensFeature`. Apps with their own translations: add the new `pat.create.*`, `pat.created.hint.mcp`, `pat.errors.codeInvalid` and `pat.mail.code.*` keys; the scope option label no longer ends in "(read)" for read-only scopes and "(read & write)" became "(read and change)".
-->

After creating an MCP token the form shows the address for the AI tool with its own copy button, and every token shows until when it is valid. The three token menu entries are now called "My tokens", "All tokens" and "Token log".
