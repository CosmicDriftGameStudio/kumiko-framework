---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
---

A signed-in user without a saved language gets the language the UI shows saved once, so notifications and mails reach them in it.

<!-- kumiko-changes
feature: user-profile
type: improvement
title: The UI language is saved for a user who has none
detail: `userProfileClient()` mounts `UserLocaleSyncGate`. When the signed-in user has no `locale`, it saves the active UI language once per page load through `user:update` (own record, `locale` only). This is one extra `user` event at the first sign-in of such a user. `UserLanguageSwitcher` in `user-profile/web` saves the choice on the user as well. Web code imports user screens and helpers from `@cosmicdrift/kumiko-bundled-features/user/web`.
migration: None. Tests that count the events or the version of a user right after sign-in see one more event when that user had no locale.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Row and toolbar actions take a translated success message with row fields
detail: `successMessage` of a row or toolbar action is a string or `{ key, params }`; params take row fields like `confirm` does.
migration: None; a string stays valid.
-->
