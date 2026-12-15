---
"@cosmicdrift/kumiko-bundled-features": patch
---

Disabling a tenant signs its members out and revokes its access tokens immediately.

<!-- kumiko-changes
feature: tenant
type: fix
title: A disabled tenant loses its sessions and access tokens at once
detail: `tenant:write:disable` used to stop new sign-ins only; sessions and personal access tokens minted before kept working until they expired. Now the handler revokes each member's sessions and tokens of that tenant in the same transaction, which also closes their live connections. Members of other tenants stay signed in there. If a revoke fails, the tenant stays enabled. After `tenant:write:enable` members sign in again as usual; revoked tokens stay revoked and must be created anew.
migration: None. Apps that disable tenants from automation should know that tokens are not restored on enable.
-->
