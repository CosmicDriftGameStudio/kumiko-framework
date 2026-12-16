---
"@cosmicdrift/kumiko-renderer": patch
---

Review round fixes in the renderer: a same-origin absolute image URL in a related photo grid is held to the file routes, switches and checkboxes anchor their hidden form input, a web list with a floating notice ends clear of it, a skipped audio jump releases the handle while the player keeps reporting, a filtered listed page keeps its back arrow, an extension section that reported empty returns when it reports content, and the too-early hint on the branded sign-in button clears once the form is valid.

<!-- kumiko-changes
feature: renderer
type: fix
title: Several renderer fixes from the review round
detail: Absolute same-origin image URLs in related photo grids stay on the file routes, boolean toggles anchor their hidden input, web lists with a floating notice end clear of it, an unreported audio jump no longer pins the handle, a filtered listed page keeps its back arrow beside the sidebar, an emptied extension section can return, and the incomplete-form hint on the branded sign-in button no longer reappears without a new press.
migration: None.
-->
