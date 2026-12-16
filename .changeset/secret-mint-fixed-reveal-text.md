---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
---

A `secretMint` reveal can show fixed values before the minted secret, for example the address the secret has to be entered at.

<!-- kumiko-changes
feature: secret-mint
type: improvement
title: secretMint reveal.texts shows fixed values before the secret
detail: `reveal.texts` takes entries of `{ text, label, copyable? }` with i18n keys. They are shown before `reveal.fields`, copyable by default, and are no part of the handler result, so a missing secret still shows the error. Boot validation requires a non-empty text and label, and the keys count as required surface keys. Existing declarations are unchanged.
-->
