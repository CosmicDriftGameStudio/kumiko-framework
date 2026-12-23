---
"@cosmicdrift/kumiko-bundled-features": patch
---

The team list takes `searchFields` to search only the email or only the display name.

<!-- kumiko-changes
feature: tenant
type: improvement
title: The team list can search only the display name
detail: `tenant:query:team:list` takes an optional `searchFields` list (`email`, `displayName`). Without it the search still looks at both. Apps whose accounts carry generated addresses, such as guest accounts, pass `["displayName"]` so a short name does not match every generated address. No change is needed in apps that search both.
-->
