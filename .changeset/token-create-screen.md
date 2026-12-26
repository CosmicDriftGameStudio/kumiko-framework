---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Creating an access token is a guided page, and its owner gets a mail 14 days before the token expires.

The create page is a client component, because a declared form cannot show the summary of the chosen rights beside the choices.

<!-- kumiko-changes
feature: personal-access-tokens
type: breaking
title: A guided page creates access tokens, and a mail warns before they expire
detail: The page lists each scope with its levels and shows the token with a first call after creating. createScreen on createPersonalAccessTokensFeature sets apiOrigin, guideUrl and blockedExamples; a scope takes an optional summary per level. The reminder is sent 14 days before the end.
migration: Mount personalAccessTokensClient from personal-access-tokens/web in your client. Generate a migration, store_api_tokens gets the column expiry_reminder_sent_at. Translate the new key patScopeLabelKey(scope) for every scope in each required language, boot names the missing ones.
affects: createPersonalAccessTokensFeature, PersonalAccessTokensOptions
-->
