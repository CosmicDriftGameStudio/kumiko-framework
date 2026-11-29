---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

A projectionDetail chart section takes `actions` in its card title row, and a timeseries chart takes `yMax` for a fixed y axis.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Chart sections get title-row actions and a fixed y axis
detail: `EditChartSection.actions` draws buttons top right in the chart card, like other section actions, and boot checks them the same way. A "timeseries" chart (dashboard panel or detail section) accepts `yMax`, e.g. 100 for a percentage, so the axis ends there instead of following data and thresholds.
-->
