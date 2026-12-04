---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
---

projectionDetail sections, relatedList sections and steps gain optional presentation options: two-thirds and third widths with `stackWithPrevious`, `chart.subtitleField`, `relatedList.descriptionField`, `headerProgress`, `footnote`, `display: "textBlocks"`, richer `photoGrid` tiles from URL columns, and `steps.placement` with done and open step icons. Every option is additive; screens without them render as before. Charts of kind "stacked-bars" also accept `ranges`, textBlocks sections draw the section's `rowActions` in each block header (replacing the built-in copy button), the projectionDetail header `statusTones` accepts "violet", and relatedList sections accept `defaultFilters` for a preselected facet chip.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Detail page layout options for sections, related lists and steps
detail: Sections accept width "third" or "two-thirds" and stackWithPrevious in the cards layout. Related lists accept descriptionField, headerProgress, footnote, display "textBlocks" and photoGrid tiles built from imageUrlField, titleField, metaField and textField. Charts accept subtitleField. steps.placement draws the step card inside a tab, with a green check for done steps and a yellow circle for open ones. Stacked-bars charts accept ranges, textBlocks draw row actions, header statusTones accept violet, and relatedList defaultFilters preselect a facet. Boot validation rejects inconsistent combinations.
-->
