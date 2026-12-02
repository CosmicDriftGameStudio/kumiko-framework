---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

tenant:write:remove-member is open to the admin roles of a tenant for members of their own tenant. This holds for every app that mounts `tenant`, without an opt-in. The removal now ends the member's sessions and revokes their access tokens for the tenant first and stops when either fails.

<!-- kumiko-changes
feature: tenant
type: improvement
title: Tenant admins can remove members of their own tenant
detail: tenant:write:remove-member now also accepts TenantAdmin and Admin. They act on the tenant of their session (a different tenantId is refused with 403), cannot remove themselves, and cannot remove a member who holds a role above their own, whether a global role of the account or a role in the tenant (the same rule as the second-factor reset). The last TenantAdmin stays protected, the audit trail names the acting admin. SystemAdmin keeps the cross-tenant path and still passes tenantId. Behaviour changes for existing apps: the handler is exposed to the assistant with risk "high", so an admin's assistant can now propose a removal too. A member holding a platform role without an assignable rank (DataProtectionOfficer) can only be removed by a SystemAdmin. The member's sessions and personal access tokens for the tenant are revoked before the membership row goes; if one of the two fails, the removal fails and the membership stays, also on the SystemAdmin path (before, the session revocation ran on the side and a failure did not stop the removal).
-->
