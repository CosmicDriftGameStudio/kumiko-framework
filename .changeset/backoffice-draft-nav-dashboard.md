---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
---

`NavDefinition.badge { query, field, tone? }` draws a count pill at the right of a menu row, only while the number is above 0; a failed query or missing rights draws nothing.

The icon set gains `film`, `store`, `play` and `circle`.

`reparentAppSchemaNavs` entries take `label` (i18n key) and `hidden` (out of the menu, screen still reachable by URL).

`mergeInto` on a reparent entry folds a nav into another nav's row: the row is active while one of its screens is open, and those screens show a tab bar with the whole group.

`NavDefinition.display: "heading"` draws a pure group at any level as a non-clickable section heading with its children always visible; boot rejects it together with `screen`, `target`, `provider` or `collapsible`.

`DashboardListPanel.countBadge { field, tone? }` shows a count pill right of the panel title, only above 0; `subtitlePlacement: "below" | "aside"` moves the subtitle under the title or keeps it at the right.

A timeseries chart answers `lines: { key, label, points, legendValue? }[]` to draw one colored line per entry with a legend; without `lines` nothing changes.

Chart `ranges` options with `days` also work on stacked-bars and keep the last N days of buckets.

`DashboardScreenDefinition.headerActions` takes `exportCsv` actions that download a CSV from a query with the current dashboard filter, range and record params.

Text-panel list items may be `{ text, icon?, tone? }` to draw an icon in the tone colour left of the text.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Nav badges, heading groups, merged nav rows and dashboard options for backoffice screens
detail: Optional nav badge, display heading, reparent label/hidden/mergeInto with tab bar, list countBadge and subtitlePlacement, timeseries lines with legend, days ranges on stacked-bars, dashboard headerActions CSV, icon list items in text panels and four new icons. All additive.
-->
