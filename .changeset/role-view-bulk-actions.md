---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

A list no longer offers a bulk action whose form the role may not open. A tenant destruction that died right after giving up now ends as `destroyFailed`, with its failure event, instead of staying on `destroying`.

<!-- kumiko-changes
feature: framework
type: fix
title: No bulk action into a form the role may not open
-->
