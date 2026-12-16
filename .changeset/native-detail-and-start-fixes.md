---
"@cosmicdrift/kumiko-renderer": patch
---

Native app fixes: yes/no values on a projection detail page read as Yes/No words instead of "false", read-only booleans read Yes or No on web too, a row's detail page no longer repeats a column that is the card's short form of another, start-page tiles and the status card open the stat group's link, long segment filters scroll as chips instead of being cut, and sidebar rows stay on one line.

<!-- kumiko-changes
feature: renderer
type: fix
title: Yes/no values, start-page targets, filter chips and sidebar rows on the native app
detail: A projection detail types every field as text, so a boolean showed as "false" on web and native; the value itself now decides and reads as the translated Yes or No. Every read-only boolean field without a renderer of its own now reads Yes or No instead of a tick or nothing, on web and native. A narrow-only list column no longer shows on the native detail page when a full column with the same label exists. Native stat tiles and the status card now open the stat group's link when the tile has no target of its own, and the status card is announced as a button. Chip filters whose labels (measured without counts) are too long for the system segmented control stay above the list as chips that scroll sideways instead of being cut off. Drawn sidebar rows stay on one line with a tail ellipsis instead of breaking words mid-word.
migration: None.
-->
