---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Standard lists no longer reload the whole page on a live signal. They fetch only the changed rows that are on screen and swap them in place. If a reload would show other rows, a button such as "Show 2 new, 1 gone" (icon plus "2 new, 1 gone" in a narrow browser window, the full text floating over the list in the native apps) appears at the start of the right-hand toolbar group, so it moves no other control, and the list stays as it is until it is clicked; a shown row that was deleted, no longer matches or sorts out of the range stands grey until then (one merely pushed to the next page does not). The last native row no longer hides under the floating button, and the notice band in a drawer keeps its distance from the metrics. A new entry behind the visible page only raises the total shown below the table, silently.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Live lists swap changed rows in place
detail: A live signal for an entityList now fetches only the changed rows that are loaded and replaces them where they stand. New, deleted or filtered-out rows do not move anything; a button appears in front of the toolbar group instead and says what a reload adds and drops ("Show 2 new, 1 gone", "Show 3 new entries", "1 entry gone, refresh"; collapsed "2 new, 1 gone"), while the shown rows that would drop stand grey (`rowMuted`) and stay clickable until the click (new `toolbarNotice` and `noticeAnnouncement` slots on DataTable, `collapsedLabel` on Button; the count is judged again with every event, so deleting or taking back a change lowers it and a returning row is no longer grey), and a click reloads the list with filter, page and scroll position kept. If the sort field of a changed row changes, an id probe checks whether the page would now show other rows; a mere reordering of the same rows gives no notice. Automatic reloads (foreign entity, event without id, resync, error) keep fetching the first page only. Lists with an active search, grouped lists and projection lists still reload as before. The notice survives a re-mixed first page of an infinite list, and events during a page request wait for its answer. New i18n keys `kumiko.list.newData.added.one`/`.other`, `.removed.one`/`.other`, `.addedAndRemoved`, `.addedShort` and `.removedShort`; `kumiko.list.newData.one`/`.other` remain for a list that only moved up. The last native row ends clear of the floating button, and the record notice in a drawer keeps its distance from the metrics.
migration: None. Locale packages add `kumiko.list.newData.added.*`, `.removed.*`, `.addedAndRemoved`, `.addedShort`, `.removedShort`, `.one` and `.other`; custom locales fall back to the English text until they translate it.
-->
