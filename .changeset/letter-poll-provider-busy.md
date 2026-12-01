---
"@cosmicdrift/kumiko-bundled-features": patch
---

poll-letters stops a group on providerBusy.

<!-- kumiko-changes
feature: letter-foundation
type: fix
title: A spent provider budget stops the poll group once
detail: When preparing a letter again hits the provider budget, the poll group stops and the requests already spent still count, instead of retrying every letter of the group.
-->
