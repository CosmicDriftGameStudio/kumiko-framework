---
"@cosmicdrift/kumiko-renderer": patch
---

Native app fixes: yes/no values on a projection detail page read as Yes/No words instead of "false", a row's detail page no longer repeats a column that only exists as the card's short form, start-page tiles and the status card open the stat group's link, long segment filters scroll as chips instead of being cut, and sidebar rows stay on one line.

<!-- kumiko-changes
feature: renderer
type: fix
title: Yes/no values, start-page targets, filter chips and sidebar rows on the native app
detail: A projection detail types every field as text, so a boolean showed as "false" on web and native; the value itself now decides and reads as the translated Yes or No. A list that has both a narrow-only column and a full column no longer lists both on the native detail page. Native stat tiles and the status card now open the stat group's link when the tile has no target of its own, and the status card is announced as a button. Chip filters whose labels are too long for the system segmented control scroll as chips instead of being cut off. Drawn sidebar rows stay on one line with a tail ellipsis instead of breaking words mid-word.
migration: None.
-->
