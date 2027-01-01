---
"@cosmicdrift/kumiko-renderer": patch
---

The total below an embedded table no longer shows float noise: 1.1 + 2.2 reads 3.3 instead of 3.3000000000000003.

<!-- kumiko-changes
feature: renderer
type: fix
title: Table totals without float noise
detail: `sumEmbeddedListColumn` cuts the sum to six decimals and takes several fields, so a labelled total over more than one column is rounded as well.
-->
