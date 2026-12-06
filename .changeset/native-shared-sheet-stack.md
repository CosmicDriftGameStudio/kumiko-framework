---
"@cosmicdrift/kumiko-renderer": patch
---

On iPhone all sheets of a screen share one native stack, so "New" in a reference picker opens the create window again.

<!-- kumiko-changes
feature: renderer
type: fix
title: iPhone reference picker offers "New" again
detail: Every system sheet of a screen now lives in one shared stack instead of bringing its own navigator, so a sheet opened from another one rises over it. On iPhone the picker offers creating as a plus in its bar, the create window carries the form's name as its title, and the gap report is gone.
-->
