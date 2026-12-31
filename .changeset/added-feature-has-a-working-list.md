---
"@cosmicdrift/kumiko-dev-server": patch
---

`kumiko add feature` creates a feature whose list works.

<!-- kumiko-changes
feature: dev-server
type: fix
title: The list of a feature made with `kumiko add feature` opens
detail: The scaffold registered the entity without its handlers, so the new sidebar entry answered "Not found". It now uses r.crud, readable and writable for the role TenantAdmin.
-->
