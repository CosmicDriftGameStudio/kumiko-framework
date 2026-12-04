---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
---

The letterhead preview draws every line as its own block and sets the footer left-aligned in small muted text, and a configEdit field counts as left as soon as its input loses focus.

<!-- kumiko-changes
feature: renderer
type: fix
title: Letterhead preview lines no longer run together, format errors show on tabbing to the info icon
detail: The configEdit preview put each row into its own block container (hosts render Text inline) and the footer rows sit side by side, left-aligned, small and muted. A field is now left when its input, textarea or select loses focus, also to the info or reset icon in the same cell, so the format error shows on the first Tab.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: WorkspaceDefinition.note can be hidden per role
detail: note takes an optional hiddenForRoles; a user holding any of them never sees the hint, even with a role from roles, so the office itself is not told that the office maintains the data.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: NavDefinition.collapsedByDefault starts a collapsible group closed
detail: With collapsible, collapsedByDefault starts the group closed unless the active screen is inside it; once the user opened or closed it the sidebar keeps that state for the session. Without collapsible the boot rule nav/collapsed-by-default-without-collapsible rejects it.
-->
