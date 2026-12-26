---
"@cosmicdrift/kumiko-bundled-features": patch
---

`createReadinessFeature({ hiddenProbes })` leaves the named probes out of tenant runs; system runs still check them. The system-check screen no longer shows the duration in milliseconds.

<!-- kumiko-changes
feature: readiness
type: improvement
title: Hide probes from tenant runs
detail: createReadinessFeature({ hiddenProbes }) leaves the named probes out of tenant runs. System runs still check them.
-->
