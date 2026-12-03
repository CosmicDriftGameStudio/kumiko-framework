---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

The Excel export of a projectionList shows what the list shows: translated headers and option values, and timestamps and dates as Excel dates.

<!-- kumiko-changes
feature: framework
type: fix
title: Excel export of a projectionList matches the web list
detail: The audit log keeps only its CSV export when an app sets the xlsx list default. Column labels and enumOption values are resolved like the list does (keys as the feature declares them, without the "<feature>:" prefix), enumOption renderers become option cells, timestamp and date renderers become date cells, and a timestamp renderer's timeZone applies. An untranslated option keeps its raw value.
-->
