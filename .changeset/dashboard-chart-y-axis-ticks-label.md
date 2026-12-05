---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

A dashboard chart takes `yAxisLabel` (i18n key), a caption above the y axis of a "timeseries" or "stacked-bars" chart. A timeseries chart also draws its y axis when plotHeight or yAxisLabel is set, and both charts use whole-number ticks when every value is a whole number.

<!-- kumiko-changes
feature: renderer
type: improvement
title: timeseries y axis, whole-number ticks and yAxisLabel on dashboard charts
detail: A dashboard chart with chart "timeseries" draws its y axis also when plotHeight or yAxisLabel is set (before only with valueFormat, unit, yMax or thresholds), with round tick values: three on the 64px sparkline, five from a plotHeight of 120px. When every value is a whole number, "timeseries" and "stacked-bars" use whole-number ticks only, so a maximum of 1 reads 0 and 1 instead of 0, 0.5, 1. The new optional yAxisLabel (i18n key) on a "timeseries" or "stacked-bars" chart draws a small caption above the y axis; stacked-bars hides it together with hideYAxis.
-->
