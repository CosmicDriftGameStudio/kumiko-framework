---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
---

projectionDetail sections, relatedList sections and steps gain optional presentation options: two-thirds and third widths with `stackWithPrevious`, `chart.subtitleField`, `relatedList.descriptionField`, `headerProgress`, `footnote`, `display: "textBlocks"`, richer `photoGrid` tiles from URL columns, and `steps.placement` with done and open step icons. Every option is additive; screens without them render as before. Charts of kind "stacked-bars" also accept `ranges`, textBlocks sections draw the section's `rowActions` in each block header (replacing the built-in copy button), the projectionDetail header `statusTones` accepts "violet", and relatedList sections accept `defaultFilters` for a preselected facet chip. Hidden relatedList columns that back a facet or `headerProgress` need no column picker, a screen embedded as a dashboard panel counts as reachable for the nav check, image columns keep their header text for screen readers only, and the card meta line check no longer counts hidden columns.

Review fixes: download urls resolve backslash paths like `/\evil.com` as foreign hosts and a failed download shows a translated message, dashboard `headerActions` honor `visibleWhen` and `disabled` gates (boot-checked), `rememberState` keeps an emptied default facet empty, and a section stacked under a narrow-only lead keeps its own visibility.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Detail page layout options for sections, related lists and steps
detail: Sections accept width "third" or "two-thirds" and stackWithPrevious in the cards layout. Related lists accept descriptionField, headerProgress, footnote, display "textBlocks" and photoGrid tiles built from imageUrlField, titleField, metaField and textField. Charts accept subtitleField. steps.placement draws the step card inside a tab, with a green check for done steps and a yellow circle for open ones. Stacked-bars charts accept ranges, textBlocks draw row actions, header statusTones accept violet, and relatedList defaultFilters preselect a facet. Hidden related-list columns behind a facet or headerProgress need no column picker, dashboard-embedded screens count as reachable, image column headers are screen-reader only, and hidden columns no longer count as card meta lines. Boot validation rejects inconsistent combinations.
-->
