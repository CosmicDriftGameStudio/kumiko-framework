---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
---

A secretMint screen takes `fieldDescriptions` (help text under each field) and `load` (start values from a query). A field takes `optionDescriptions` (text under each checkbox of a multiSelect).

<!-- kumiko-changes
feature: renderer
type: improvement
title: Help text and loaded start values on token forms
detail: `SecretMintScreenDefinition.fieldDescriptions` works like the actionForm option. `SecretMintScreenDefinition.load` runs a query without parameters on open; its result, cut down to the declared fields, replaces the field defaults, and the form only shows once it has arrived. `EditFieldSpec.optionDescriptions` puts a text under each option of a multiSelect with `display: "checkboxes"`. Boot rejects a misplaced optionDescriptions.
-->

A `secretMint` reveal field can show non-secret values next to the secret: `display: "appUrl"` turns a path of the app into the full address, `display: "date"` formats an instant.
