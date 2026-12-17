---
"@cosmicdrift/kumiko-renderer": patch
---

In the native app a page whose first load fails now shows the error sentence with "Try again" instead of a blank page. A list that fails to reload shows its notice below the page title, where it can be read and tapped, instead of under the navigation bar.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native error notices are readable
detail: A query error banner mixed plain text with an element, which React Native rejects, so the whole page stayed empty. Mixed banner children now render as text runs with the element between them. A native list that is the whole screen also carries its reload notice and list notice in its scrolling header, and a list without any answer shows its notice in a scroll area below the navigation bar.
migration: None.
-->
