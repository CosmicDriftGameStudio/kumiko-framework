---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
---

Password mails name the app, the sign-in page offers a first-time path, text fields count characters, and text lists sort without splitting case.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Password mails name the app, sign-in offers "First time here? Set your password"
detail: The reset and initial-password mails name the app in subject and first line when the mail has an app name, and stay neutral otherwise (the reset text also fits someone who never had a password). Stored mail texts are rebuilt from the translations, so a tenant override keeps its old text. The sign-in page of an app without self-signup shows a second link next to "Forgot password?" that opens `/forgot-password?first=1`, which says "Set your password" instead of "Reset password". A subject may now use `{{#if name}}…{{else}}…{{/if}}`; a misplaced or unclosed one is rejected on save.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Text fields show "143 / 200" while typing
detail: Text and long-text fields with a maxLength show the typed length under the field. Over the limit the counter turns red and the too-long message appears at once; nothing is cut. Custom primitives that map every `TextProps["variant"]` in an exhaustive `Record` must add the new value `error`.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: Text lists sort without splitting upper and lower case
detail: Sorting a list by a text column now uses ICU collation, so "apple" and "Banana" sort together. An index on a text column in the default collation no longer carries this ORDER BY; add an index with `COLLATE "und-x-icu"` where a large list sorts by text.
-->
