---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

A column of an action-form preview list takes `type: "select"` with `options`, so a raw key shows as its label.

<!-- kumiko-changes
feature: types
type: improvement
title: Select columns in preview lists
detail: ActionFormPreviewList columns accept type select with options of value, label and optional tone.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: Boot rule action-form-preview/select-column-options
detail: A select column needs options and only a select column may list them; option labels count as required surface keys.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Preview list shows select values as labels
detail: A select column shows the option label, as a tone pill where the surface has one; a value without an option shows as it is.
-->
