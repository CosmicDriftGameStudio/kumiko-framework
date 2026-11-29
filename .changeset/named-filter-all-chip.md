---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

`namedFilterFacet.allChip` adds a leading "All" chip to the chips display.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Named filter chips can lead with an "All" chip
detail: `namedFilterFacet: { display: "chips", allChip: true }` puts an "All" chip first that clears the named filter, with its own hit count under `showCounts`. Select display always had it. Boot rejects `allChip` together with `defaultNamedFilter`, because the default would apply again right after "All".
-->
