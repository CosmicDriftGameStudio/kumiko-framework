---
"@cosmicdrift/kumiko-guards": patch
---

`contractNames` and `nativeNames` of the native-parity guard live in their own module, exported as `@cosmicdrift/kumiko-guards/native-parity`.

<!-- kumiko-changes
feature: guards
type: improvement
title: Native-parity name readers as a subpath export
detail: contractNames(source) reads the CorePrimitives entries and nativeNames(source) the natively bound ones. Both are pure regex functions in native-parity-names.ts without ts-morph or the guard kit, so tools such as docgen can import them instead of copying them.
-->
