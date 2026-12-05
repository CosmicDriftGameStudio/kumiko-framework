---
"@cosmicdrift/kumiko-renderer": patch
---

The list "Reset" link ignores a chip facet without an "All" chip that has a default (`allLabel: false`): picking another option there is a choice, so the link shows only when another facet differs from its default.

<!-- kumiko-changes
feature: renderer
type: fix
title: facet reset link ignores mandatory-choice facets
detail: A chip facet with allLabel false and a default always has one option chosen, for example language chips DE/EN/ES with defaultFilters { language: ["de"] }. Switching to EN no longer shows "Reset"; before, the link appeared and jumped back to the default. The link still shows while any other facet differs from its default, and a reset still returns every facet to its default. Applies to entityList, projectionList and relatedList alike.
-->
