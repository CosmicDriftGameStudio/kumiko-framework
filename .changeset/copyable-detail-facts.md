---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

A read-only field (EditFieldSpec) and actionForm fact rows take `copyable`.

<!-- kumiko-changes
feature: renderer
type: improvement
title: copyable on a field and on actionForm fact rows
detail: A read-only field entry `{ field, copyable: true }` shows a copy button beside its value, and an actionForm `successFacts` / preview fact with `copyable: true` shows one in its name-value row. The button reuses the secret-mint copy button and its texts (`kumiko.secretMint.copy`, `kumiko.secretMint.copied`); an empty value gets none.
-->
