---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
---

A relatedList with `display: "textBlocks"` or `photoGrid` draws its facets above the blocks, `showHeader: false` drops the table header row, a select facet takes `allLabel`, and a primary header action listed in `inlineActions` keeps its declared position.

Changed behavior: screens whose `inlineActions` contain the primary action id now show the header buttons in the order the actions are declared; before, the primary action always led.

<!-- kumiko-changes
feature: renderer
type: improvement
title: relatedList facets over text blocks and photo grid, showHeader, facet allLabel
detail: Facets of a relatedList with display "textBlocks" or photoGrid are drawn above the blocks, also when empty (DataTableProps.bodyOverride). EditRelatedListSection takes showHeader false (rejected at boot with textBlocks/photoGrid). A select facet with chips or segment display takes allLabel, an i18n key replacing the "All" chip. When inlineActions lists the primary action, the header buttons follow the declared action order.
-->
