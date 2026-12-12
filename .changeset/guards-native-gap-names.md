---
"@cosmicdrift/kumiko-guards": patch
---

`nativeGapNames(source)` in the native-parity subpath lists the partial gaps a native source reports.

<!-- kumiko-changes
feature: guards
type: improvement
title: nativeGapNames reads partial native gaps from source
detail: nativeGapNames(source) returns the statically readable names passed to ReportGap, useReportGap and gaps.push (e.g. "DataTable facet search"), with template holes as <name>, so docs can list partial gaps beside the CorePrimitives coverage.
-->
