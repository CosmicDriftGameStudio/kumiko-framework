---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

On the iPhone system look, a list that is the screen body always gets the large title, an offline list says "No connection, as of 8:12" as a grey line under the title instead of a banner with a button, an empty date is the tinted word "Choose", section headers carry no symbols, the lock page is the brand, one "Unlock with Face ID" capsule and a small grey "Sign out", and the web-only parts of the profile screen are value rows. `NativeParagraphCell` takes `variant` and `onTruncatedChange`. An extension section's `native` branch may carry `valueField` or `masked`.

<!-- kumiko-changes
feature: renderer
type: improvement
title: iPhone system look: list titles, offline line, date value, lock page, profile rows
detail: In the iPhone system look (not the brand look, not Android) a list that is the screen body owns the large title even when its own title key differs from the menu label, a list without network shows the grey offline line under the title (retry stays a screen-reader action and pull-to-refresh), an empty date is the tinted word instead of a grey button, section headers have no symbols, the lock page centres the brand with a capsule "Unlock with Face ID" and always offers "Sign out" as a small grey text button, and an extension section declared with `native: { hint, valueField }` or `{ hint, masked }` is a value row with the hint as footnote. The user profile uses this for email and password. `NativeParagraphCell` gets `variant` ("body", "muted", "footnote") and `onTruncatedChange`. New i18n key `kumiko.native.appLock.unlockFaceId`.
migration: None.
-->
