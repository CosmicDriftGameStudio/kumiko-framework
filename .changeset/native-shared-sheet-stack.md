---
"@cosmicdrift/kumiko-renderer": patch
---

On iPhone all sheets of a screen share one native stack, so "New" in a reference picker opens the create window again.

<!-- kumiko-changes
feature: renderer
type: fix
title: iPhone reference picker offers "New" again
detail: Every system sheet of a screen now lives in one shared stack instead of bringing its own navigator, so a sheet opened from another one rises over it. The create row in a reference picker is shown under the system sheet again and no longer reported as a gap.
-->
