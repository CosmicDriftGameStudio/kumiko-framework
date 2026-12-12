---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

An entityList screen takes `createCap`, the name of a cap. Once its usage has reached the limit, the create button (page header, toolbar, native header "+", Android floating button, empty state) is disabled instead of opening a form that only fails on save (new key `kumiko.list.createCapReached`, "Limit reached"). Web shows the reason as a tooltip and as the button's described-by text; natively the button is greyed out and carries the reason in its accessibility label (also the single floating button of the start page), and only the empty-state button and the start page menu entry also print it as text. The usage reloads after a write of the list and on live events of its entities (a burst is one request, shared with every other view of the usage); the native start page disables the create menu entry of a full list and follows live events of the capped lists. Recipe: `samples/recipes/list-create-cap`. Fits only caps without tolerance (and not `showLimit: false`, which never locks): with `burstable`, `storage` or `egress` the server still accepts writes over the limit, and without `usageVisibleTo` only admin roles read the usage.

<!-- kumiko-changes
feature: renderer
type: improvement
title: createCap on entityList disables Create at the cap limit
detail: Set createCap to a cap name; while cap-overview reports used >= limit for it, the list's create button is disabled on web and native. Without cap-overview or while usage is unknown the button stays enabled and the server still rejects.
-->
