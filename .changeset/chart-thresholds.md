---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

Timeseries charts take threshold lines.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Threshold lines in timeseries charts
detail: A timeseries chart (dashboard panel or detail chart section) takes `thresholds: [{ value, label?, tone?: "bad" | "warn" | "neutral" }]`. Each draws a dashed line over the full width with its label at the top left, colored from the theme status tokens, and the y axis grows to include the limit. Boot validation rejects thresholds on other chart kinds, a non-finite value or an unknown tone.
-->
