---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
---

A `secretMint` reveal can show a fixed value next to the minted secret, for example the address the secret has to be entered at.

<!-- kumiko-changes
feature: secret-mint
type: improvement
title: secretMint reveal.fields accepts a fixed text entry
detail: A reveal.fields entry is either { field, label, display?, copyable? } (a value from the handler result) or { text, label, copyable? } where text is an i18n key shown and copyable like the other values, in list order. Boot validation requires exactly one of field and text per entry, a non-empty text, and at least one field entry; text keys count as required surface keys. Existing field entries are unchanged.
-->
