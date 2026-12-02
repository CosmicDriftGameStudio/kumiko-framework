---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
---

Timeseries charts show time labels on the x axis and accept a range switch with day windows.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Timeseries charts get an x axis with time labels and an optional range switch
detail: Line charts in dashboards and record sections now label the x axis on local midnights (days) or full hours (window up to two days), at most 8 labels wide and 4 narrow, each at its real time position; TimeseriesChart xAxis also takes explicit label times via `at`. The range switch is as wide as its content, and a threshold label sits right-aligned above its line on a solid chip. A chart "timeseries" accepts ranges, whose options set days (window length ending at the last point; omitted shows everything) instead of months. Boot rejects an option with both months and days, months on a timeseries, days on a stacked-area and a days value that is not a positive integer. brush and initialWindow stay stacked-area only.
-->
