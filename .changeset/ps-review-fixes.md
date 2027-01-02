---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
---

Fixes for reference fields, required marks, single chart values and the API guide.

<!-- kumiko-changes
feature: renderer
type: fix
title: A reference can be removed from a record again
detail: An optional reference field with a value offers a row with its emptyLabel (or None) that empties it.
-->
<!-- kumiko-changes
feature: renderer
type: fix
title: Fields nobody can change have no required mark
detail: Read-only fields no longer show the asterisk.
-->
<!-- kumiko-changes
feature: renderer
type: fix
title: A single measurement stands at its time
detail: A time series with one value no longer draws it in the middle of the chart.
-->
<!-- kumiko-changes
feature: agent-tools
type: fix
title: The API guide describes unknown_field correctly
detail: unknown_field only comes from the fields list of a list query; other unknown keys are ignored.
-->
<!-- kumiko-changes
feature: renderer
type: fix
title: Long field labels can be read in full on a phone
detail: Below 640 px a label above its field wraps instead of being cut off.
-->
