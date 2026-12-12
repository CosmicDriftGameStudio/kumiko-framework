---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

An entityList screen takes `createCap`, the name of a cap. Once its usage has reached the limit, the create button (page header, toolbar, native header "+", Android floating button, empty state) is disabled instead of opening a form that only fails on save, and says "Limit reached" (new key `kumiko.list.createCapReached`). The usage reloads after a write of the list and on live events of its entity; the native start page disables the create menu entry of a full list. Fits only caps without tolerance: with `burstable`, `storage` or `egress` the server still accepts writes over the limit, and without `usageVisibleTo` only admin roles read the usage.

<!-- kumiko-changes
feature: renderer
type: improvement
title: createCap on entityList disables Create at the cap limit
detail: Set createCap to a cap name; while cap-overview reports used >= limit for it, the list's create button is disabled on web and native. Without cap-overview or while usage is unknown the button stays enabled and the server still rejects.
-->
