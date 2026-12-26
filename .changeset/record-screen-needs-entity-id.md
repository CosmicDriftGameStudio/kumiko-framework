---
"@cosmicdrift/kumiko-ai-foundation": patch
"@cosmicdrift/kumiko-ai-pipeline": patch
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
"@cosmicdrift/kumiko-types": patch
---

"Edit" in AI providers opens the provider instead of an empty form, and a row action that forgets its record fails at boot.

<!-- kumiko-changes
feature: ai-foundation
type: fix
title: Edit in AI providers opens the chosen provider
detail: The pencil opened the empty "New provider" form, so a wrong address or an old key could not be corrected. It now opens the provider of that row, and the address field shows an example with its path. "Open" on a golden example (ai-pipeline) had the same fault.
-->

<!-- kumiko-changes
feature: framework
type: breaking
title: A row action that opens a record page without naming the record fails at boot
detail: A `navigate` rowAction to a `projectionDetail`, or to an `entityEdit` other than the list's own entity form, needs `entityId`. Without it the page opened empty or as a new record. `singleton` targets and actions with `params` are exempt.
affects: all
migration: Set `entityId` on the rowAction to the row field that holds the record's id, usually `entityId: "id"`.
-->
