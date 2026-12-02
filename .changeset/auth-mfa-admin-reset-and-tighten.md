---
"@cosmicdrift/kumiko-bundled-features": patch
---

auth-mfa: admins can reset a member's second factor, and tenants can tighten the MFA requirement. Both are opt-in.

<!-- kumiko-changes
feature: auth-mfa
type: improvement
title: Admins reset a member's two-factor authentication
detail: With `createAuthMfaFeature({ adminReset: { appName } })` (needs the delivery feature) a tenant admin removes the second factor of a member who lost the device through `auth-mfa:write:admin-reset` `{ userId, currentPassword, mfaCode }`. The reset removes the second factor of the affected person, whether authenticator app or e-mail code, and removes every factor row the person has. `adminReset` requires `"totp"` in `factors` (the feature throws at creation otherwise). The admin re-confirms with password and own authenticator code; an admin who has only the e-mail factor cannot reset. The form (`auth-mfa-admin-reset`, opened from the members list through a `memberRowActions` entry) shows the person by name in the field "Person"; the only parameter is `userId`. A member who holds a role above the admin (global or in the tenant) is refused. The member's sessions in that tenant are ended first, then their access tokens of this tenant (not those of other tenants; through the new system-only handler personal-access-tokens:write:revoke-for-user) are revoked, and only if both work the second factor is removed, so nothing stays half reset; then a mail says who did it.
-->

<!-- kumiko-changes
feature: auth-mfa
type: improvement
title: Tenant admins can tighten the two-factor requirement
detail: With `createAuthMfaFeature({ tenantMayTightenRequiredPolicy: true })` the `auth-mfa:config:required` key becomes writable by tenant admins and appears in the tenant settings. A tenant can only choose a requirement at least as strict as the app default or system value it inherits, never a weaker one. With the option, a system value raised later also applies to tenants with their own weaker row: the effective requirement at login is the stricter of the tenant value and the inherited one. Without the option the key stays system-only. With the option the tenant row belongs to the tenant's admins, so a value an operator writes into it is not a floor: an admin can lower it to the inherited level or reset it. Operators set a floor through the app default or the system row.
-->
