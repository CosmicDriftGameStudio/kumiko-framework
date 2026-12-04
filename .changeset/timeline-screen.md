---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

New `timeline` screen type: lanes on a time axis, one query per lane, with bars, gaps, flags and month, quarter and year views.

<!-- kumiko-changes
feature: renderer
type: improvement
title: New timeline screen type with lanes, gaps and month/quarter/year views
detail: A timeline screen draws one lane per query on a month, quarter or year axis with Back, Today and Next; overlapping entries stack, entries without an end are flags, a gap is dashed, lane chips switch lanes off and an optional select filter joins every lane query.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: New timeline screen type with lanes, gaps and month/quarter/year views
detail: Boot validates a timeline screen: lanes must not be empty, lane ids must be unique, every lane query must be registered and a filter needs a payload key other than from or to, and options.
-->
