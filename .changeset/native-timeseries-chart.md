---
"@cosmicdrift/kumiko-renderer": patch
---

The native time series chart looks like the web one: filled area under a single line, a round scale with the unit, four date labels and an optional dashed reference line.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native time series chart matches the web chart
detail: A single line now has a soft area underneath, the y scale shows three round values with the unit, the date axis carries four labels (short dates within a year, "Today" at the current day), and the new `referenceLine` prop of the chart primitive draws a dashed limit line with a caption.
-->
