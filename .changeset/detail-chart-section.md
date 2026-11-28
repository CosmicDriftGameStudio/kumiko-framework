---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

A projectionDetail can show a chart section fed from a detail query field.

<!-- kumiko-changes
feature: renderer
type: improvement
title: projectionDetail chart section
detail: A projectionDetail layout takes `{ kind: "chart", title, subtitle?, field, chart }`, where `chart` is the same config as a dashboard chart panel and `field` names a detail query output field holding the chart data. Sections with the same `id` stack in one tab. Boot validation rejects the section on any other screen kind and a `field` the query does not output. The renderer reads the section through the optional `Chart` primitive; a platform without one shows nothing.
-->
