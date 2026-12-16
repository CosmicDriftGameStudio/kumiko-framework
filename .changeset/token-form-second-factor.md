---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The "Create token" form explains itself and also checks an e-mailed second-factor code. An app that mounts auth-mfa must hand its verifier to the token feature, otherwise it no longer boots.

<!-- kumiko-changes
feature: personal-access-tokens
type: breaking
title: An app with auth-mfa must pass mfaVerifier to the token feature
detail: New boot check `personal-access-tokens/mfa-verifier-missing`. Until now an app that mounted auth-mfa without handing over the verifier let tokens be created without the second factor, and nothing said so.
affects: createPersonalAccessTokensFeature, mfaVerifier
migration: Pass `mfaVerifier: mfaVerifierFromFeature(authMfa)` to `createPersonalAccessTokensFeature`. With `composeAuthStack`, take the feature named `auth-mfa` out of the returned list.
-->

<!-- kumiko-changes
feature: personal-access-tokens
type: improvement
title: Clearer create-token form with an e-mailed second-factor code
detail: The form states what the token is for, what it may read (and that it cannot change anything), shows a concrete validity in days and the code field only when the account needs one. Accounts whose second factor is the e-mail code get a "Send code" button (new handler `create-code-request`, new query `create-form`); `create` accepts `emailRequestId` and `emailCode`. Scopes can carry a `description`. After creating an MCP token the form shows the address for the AI tool with its own copy button, and every token shows until when it is valid. The token menu entries are called "My tokens", "All tokens" and "Token log". Apps with their own translations add the new `pat.create.*`, `pat.created.*`, `pat.errors.codeInvalid`, `pat.errors.emailNotVerified` and `pat.mail.code.*` keys; the scope option label no longer ends in "(read)" for read-only scopes and "(read & write)" became "(read and change)".
-->
