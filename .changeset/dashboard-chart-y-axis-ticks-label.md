---
"@cosmicdrift/kumiko-types": minor
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-renderer": patch
---

A dashboard chart takes `yAxisLabel` (i18n key), a caption above the y axis of a "timeseries" or "stacked-bars" chart. A timeseries chart now always draws its y axis, and both charts use whole-number ticks when every value is a whole number.

<!-- kumiko-changes
feature: renderer
type: feature
title: timeseries y axis, whole-number ticks and yAxisLabel on dashboard charts
detail: A dashboard chart with chart "timeseries" always draws a y axis with round tick values (three on the 64px sparkline, five from a plotHeight of 120px), formatted with the panel's valueFormat; before it showed only the lines unless valueFormat, unit, yMax or thresholds was set. When every value is a whole number, "timeseries" and "stacked-bars" use whole-number ticks only, so a maximum of 1 reads 0 and 1 instead of 0, 0.5, 1. The new optional yAxisLabel (i18n key) on a "timeseries" or "stacked-bars" chart draws a small caption above the y axis; stacked-bars hides it together with hideYAxis.
-->
