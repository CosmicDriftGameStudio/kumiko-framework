---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
---

A secretMint screen takes `fieldDescriptions` (help text under each field) and `load` (start values from a query). A field takes `optionDescriptions` (text under each checkbox of a multiSelect) and `codeRequest` (a "send code" button that fills another field).

<!-- kumiko-changes
feature: renderer
type: feat
title: Help text, loaded start values and a send-code button on token forms
detail: `SecretMintScreenDefinition.fieldDescriptions` works like the actionForm option. `SecretMintScreenDefinition.load` runs a query without parameters on open; its result, cut down to the declared fields, replaces the field defaults, and the form only shows once it has arrived. `EditFieldSpec.optionDescriptions` puts a text under each option of a multiSelect with `display: "checkboxes"`. `EditFieldSpec.codeRequest` adds a button beside a single-line text field that calls a write handler with an empty payload, writes `result[resultField]` into `targetField` and shows `sentText`. Boot rejects a misplaced optionDescriptions or codeRequest.
migration: None.
-->

A `secretMint` reveal field can show non-secret values next to the secret: `display: "appUrl"` turns a path of the app into the full address, `display: "date"` formats an instant.
