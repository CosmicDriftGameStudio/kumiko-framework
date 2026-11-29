---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
---

A projectionDetail scopes metrics and the summary to tabs, places the metric band after the guidance on wide screens, stacks the banner title, shows a busy banner, resolves row-text labels on record and banner actions, and explains disabled overflow items.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Record detail: tab-scoped metrics and summary, banner layout and busy state, ref labels, disabled reasons in menus
detail: `MetricSpec.showOnTabs` and `RecordSummarySpec.showOnTabs` show a metric or the summary only on the listed tabs (hidden while no tab is active, like header actions); boot rejects unknown section ids and non-tabs layouts. `metricsPlacement.wide: "after-guidance"` puts the metric band below summary, banner and steps on every viewport. `RecordBannerSpec.layout: "stacked"` draws the title bold above the text, and `RecordNotice.busy` swaps the icon for a spinner (still under `prefers-reduced-motion`). `RowAction.label` accepts `{ key, params }` like `confirm` and `disabledReason`, on record, banner and step actions; boot rejects it on list row actions (`screen/row-action-label-ref`). `ActionMenuItemSpec.disabledReason` shows under the label of a disabled overflow or page-header menu item. `showTitleInTab: true` on a section keeps its title as the card heading on a single-section tab, where it is otherwise hidden behind the tab name. `stepList.titleField` takes the section title from a record field (empty falls back to `title`; boot checks the field is in the query output). `header.secondaryStatusFormat` formats the second badge like `statusFormat` does the first, so no hidden translated field is needed.
-->
