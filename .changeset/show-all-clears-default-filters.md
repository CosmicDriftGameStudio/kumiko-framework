---
"@cosmicdrift/kumiko-renderer": patch
---

Show all in an empty list clears the default filters again.

<!-- kumiko-changes
feature: renderer
type: fix
title: Show all in an empty list clears the default filters again
detail: The empty-state Show all button of a list with defaultFilters switched the defaults back on instead of off, so it did nothing. It now drops them; the filter bar reset still returns to the defaults.
-->
