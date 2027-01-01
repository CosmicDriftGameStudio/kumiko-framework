---
"@cosmicdrift/kumiko-renderer": patch
---

The web charts read better: exact amounts in tooltips, round y-axis steps, and a tooltip and reference lines on SignedBarChart.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Clearer charts, with a tooltip and reference lines on SignedBarChart
detail: SignedBarChart takes `referenceLines` and opens a tooltip on hover or tap; its per-segment `<title>` elements are gone. NumericLineChart draws thicker series lines and opens its tooltip on tap. StackedAreaChart shows `formatValue` instead of `formatAxisValue` amounts in its tooltip, which now lies above the marker labels, and labels its y axis in round steps. `ChartMarker` takes `solid`. With `markerLabels` and a marker legend, narrow charts list each marker once; an entry whose `legendLabel` differs from a marker's `label` stays. The today line and label are left out when the visible window does not contain today, and a range preset with today outside the data keeps its length from the first or up to the last point.
-->
