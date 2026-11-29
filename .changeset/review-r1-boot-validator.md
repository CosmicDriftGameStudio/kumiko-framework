---
"@cosmicdrift/kumiko-framework": patch
---

Boot validation closes gaps in screen configs: dashboard `headerNavigation` checks `visibleWhen` and duplicate ids, relatedList cell editors check the query output, `{ all: [] }` conditions are rejected in more places, actionForm `byField` texts check option keys, `typeToConfirm: { field }` checks the field, and bulk handler schemas with `.transform()` or `.length(n)` are read correctly. Required i18n keys now include `headerNavigation` labels and `disabledReason`.

<!-- kumiko-changes
feature: framework
type: fix
title: Boot validation covers more screen config mistakes
detail: A dashboard headerNavigation entry with a mistyped visibleWhen query or field, a duplicate id, a relatedList cell editor whose query lacks the edited field, id or when field, an empty all condition in an entityEdit readOnly or a projectionDetail metric or section visibleWhen, a byField text with a misspelled option key or an empty text, and a typeToConfirm field that names no field now fail at boot instead of misbehaving at runtime. A bulk handler schema ending in .transform() or z.preprocess() is no longer reported as not an object, and .length(n) counts as a bound. headerNavigation labels and disabledReason texts join the required i18n keys.
-->
