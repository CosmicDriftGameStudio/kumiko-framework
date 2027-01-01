---
"@cosmicdrift/kumiko-bundled-features": patch
---

"Remove from team" on the members screen works for a SystemAdmin: the row action now sends the tenant of the row, which the server requires from a SystemAdmin. `tenant:query:team:list` rows carry `tenantId`.

<!-- kumiko-changes
feature: tenant
type: fix
title: A SystemAdmin can remove a member from the members screen
detail: The action failed with "tenantId required"; it now sends the tenant of the shown row.
-->
