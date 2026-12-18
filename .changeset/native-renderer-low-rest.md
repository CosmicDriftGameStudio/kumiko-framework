---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Native forms, lists and headers hold up better: the sign-in page scrolls above the keyboard, a row button cannot fire twice together with its menu entry, and a refresh that fails no longer ends in an unhandled error. The offline notice names the day when the data is older than today. A list whose query answers the wrong shape shows the error banner instead of crashing.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native renderer small fixes
detail: The sign-in page without a brand scrolls above the keyboard. Scrolling to the first error no longer closes the keyboard in windows that shrink for it. A row button and the same menu action share one single-flight lock. The search field header takes a new hint color. The offline notice adds the day for data from an earlier day. A projection list with a non-array `rows` shows the bad-shape banner. Custom fields do not refuse an edit that follows the form's own save.
migration: None.
-->
