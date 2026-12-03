---
"@cosmicdrift/kumiko-bundled-features": patch
---

`personal-access-tokens:write:revoke-for-user` is dispatch-only: other features still call it through the dispatcher, HTTP answers 404.

<!-- kumiko-changes
feature: personal-access-tokens
type: fix
title: revoke-for-user is reachable only through the dispatcher
detail: The handler that revokes a member's access tokens is meant for tenant remove-member and the MFA admin reset. Over HTTP it now answers 404, so the role-access contract test also passes in apps that switch the feature off.
-->
