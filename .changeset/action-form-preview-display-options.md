---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

Action form previews take `display`, `placement`, `titleField`, `assistField` and `submitLabelField`; field labels and descriptions take `byField`.

- `preview.display: "list"` shows facts and the list as name/value rows, however long the values (boot rule `action-form-preview/list-display-columns`: two columns, no footer).
- `preview.placement: "beforeFields"` renders the panel above all fields through the new `RenderEdit` prop `aboveSections` (boot rule `action-form-preview/placement-with-section`).
- `preview.titleField` takes the panel title from a flat result field, falling back to `title`.
- `preview.assistField` shows a result field as a blue sparkles banner below the facts and list.
- `preview.submitLabelField` takes the submit button label from a result field, falling back to `submitLabel`.
- `FieldTextRef` accepts `{ byField, keys, otherwise }`, which picks the i18n key by the current value of another form field; the i18n guard collects all its keys and the boot rule `form/field-text-param-unknown-field` checks `byField`.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Action form preview options and byField texts
detail: An actionForm `preview` takes `display: "list"`, `placement: "beforeFields"`, `titleField`, `assistField` and `submitLabelField`. A `fieldLabels` or `fieldDescriptions` entry takes `{ byField, keys, otherwise }` to pick the text by another field's value. Boot validation rejects `display: "list"` without exactly two list columns or with a footer, `placement` together with `section`, and an unknown `byField`.
-->
