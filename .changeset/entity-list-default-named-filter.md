---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
---

entityList `defaultNamedFilter` opens the list with one named filter active.

<!-- kumiko-changes
feature: renderer
type: improvement
title: entityList can open with a default named filter
detail: `defaultNamedFilter` names one id of `namedFilters`, like on a projectionList. While the URL carries no filter, that chip is active and the filter is sent with every list and count query; `defaultFilters` are not applied meanwhile. The user switches to another chip; the default itself cannot be switched off. Boot fails when the id is not in `namedFilters` or together with `namedFilterFacet.allChip`.
-->
