---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

A `select` or `reference` field takes `emptyLabel`, the text for "nothing chosen".

<!-- kumiko-changes
feature: types
type: improvement
title: emptyLabel on select and reference fields
detail: EditFieldSpec accepts emptyLabel (i18n key or literal) for a select or reference field of a form.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: Boot rule form/empty-label-field-type
detail: emptyLabel on a field that is neither select nor reference fails boot; the key counts as a required surface key.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Own wording for the empty choice
detail: The web and native select inputs show emptyLabel as the value while nothing is chosen and, on an optional single select, as the row that clears the choice.
-->
