---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-dev-server": patch
---

One open invite link per company: whoever opens it asks to join, an administrator lets them in.

<!-- kumiko-changes
feature: auth-join-link
type: improvement
title: Open invite link for a whole group
detail: Mount `createAuthJoinLinkFeature({ hmacSecret })` next to auth-email-password with `invite` (from `@cosmicdrift/kumiko-bundled-features/auth-join-link`). Apps that mount tenant themselves also set `createTenantFeature({ joinLink: true })`. The app needs `anonymousAccess`. The public page `/join` takes a name and an email address; "let in" sends an ordinary invitation. Open requests are deleted after 30 days. The role rules of `invite` (`canAssignRole`, `additionalAssignableRoles`) apply to the link, and a server does not start with the feature but without `invite`. `join-request-admit` takes an optional `role` for this one person. The name from the request becomes the display name of the new account. Without the feature nothing changes.
-->

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Invitations without a password where the code login is on
detail: With `"code"` in `loginMethods`, an invitation is accepted without setting a password, also next to `"password"`; a password that is sent along is still checked and stored, and one can be set later through "forgot password". The sign-in page follows the order of `loginMethods`: with `"code"` first the mailed code is the main way.
-->

<!-- kumiko-changes
feature: tenant
type: improvement
title: Invitations can carry the invitee's name
detail: `invite-create` takes an optional `name`, used as the display name when accepting creates the account. Invitations get a new column (`invitee_name`, personal data, same erasure and retention as the address), so existing apps run `kumiko schema generate` and apply the migration.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: No "New" button or form field the role would be refused
detail: The client schema follows write handlers and `field.access`: "New" appears only for roles that may call the create handler, a field the role may not read or write is left out of forms, a readable but not writable one is read-only.
-->

<!-- kumiko-changes
feature: tenant
type: improvement
title: Member names for roles without administrator rights
detail: `additionalMemberDirectoryRoles` (on the tenant feature, `composeFeatures` and the run-app options) names roles that may resolve the members of their own tenant to id and display name. Nothing else is returned and the default is unchanged; the boot refuses anonymous and unknown roles. A member without a readable name shows as "—" instead of the raw id.
-->
