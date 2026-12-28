---
"@cosmicdrift/kumiko-renderer": patch
---

Screens show failures, full texts and reasons instead of blank or misleading areas.

<!-- kumiko-changes
feature: renderer
type: fix
title: Panels, forms and native controls say what is going on
detail: A collapsible dashboard panel shows its error instead of staying closed, and counts 0 when empty. A date of the current day reads "today". A phone list row uses the narrow detail field in its contact line. The blocked mail button and the delete-for-good dialog say why. Erased personal data reads "Deleted" in related blocks, feeds, photo grids and native lists. A detail summary or step subtitle holding only erased data is left out. A form with a loaded record stays on screen while that record reloads. Only the reload after a resetOnSuccess submit shows loading, so nothing typed into the old form gets lost. Detail breadcrumbs, banners, steps, step lists and progress bars also read "Deleted" for erased data. Date quick choices and new-record defaults follow the app clock. Undo of an action form no longer overwrites input typed while the record reloads. Segmented controls leave room for East Asian labels. On native, fields are revealed above content docked over the keyboard, a long button label stays inside the screen, and a list subtitle is only dropped when the title contains its whole words.
-->
