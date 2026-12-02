---
"@cosmicdrift/kumiko-renderer": patch
---

actionForm load finds its record id under `load.idParam` in the prefill and URL params, so forms opened by the assistant or a mapped navigate action load their record.

<!-- kumiko-changes
feature: renderer
type: fix
title: actionForm load reads its record id from load.idParam in the prefill and URL params
detail: A form opened by the assistant or a navigate action with params.map now finds its record id under the name load.idParam, so the load query runs instead of showing the missing-id hint.
-->
