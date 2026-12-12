---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
---

An entityList screen takes `createCap`, the name of a cap. Once its usage has reached the limit, the create button (page header, toolbar, native header "+", Android floating button, empty state) is disabled instead of opening a form that only fails on save.

<!-- kumiko-changes
feature: renderer
type: feature
title: createCap on entityList disables Create at the cap limit
detail: Set createCap to a cap name; while cap-overview reports used >= limit for it, the list's create button is disabled on web and native. Without cap-overview or while usage is unknown the button stays enabled and the server still rejects.
-->
