---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Standard lists no longer reload the whole page on a live signal. They fetch only the changed rows that are on screen and swap them in place. If a reload would show other rows, a "Show new data" button appears in the toolbar and the list stays as it is until it is clicked.

<!-- kumiko-changes
feature: renderer
type: feature
title: Live lists swap changed rows in place
detail: A live signal for an entityList now fetches only the changed rows that are loaded and replaces them where they stand. New, deleted or filtered-out rows do not move anything; a "Show new data" button appears in the toolbar instead, and a click reloads the list with filter, page and scroll position kept. Lists with an active search, grouped lists and projection lists still reload as before. New i18n key `kumiko.list.newData`.
migration: None. Locale packages add `kumiko.list.newData`; custom locales fall back to the English text until they translate it.
-->
