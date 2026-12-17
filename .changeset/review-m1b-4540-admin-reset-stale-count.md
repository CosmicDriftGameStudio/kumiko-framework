---
"@cosmicdrift/kumiko-bundled-features": minor
---

The reset revokes the member's sessions and access tokens in the tenant before the passkey provider runs, and the mail and the answer name passkeys as removed only when the provider reports a removal. Before, a member who joined another tenant between count and removal kept sessions and was told the passkeys were gone. A cleanup provider's remove handler must return { removed: number }.

<!-- kumiko-changes
feature: auth-mfa
type: breaking
title: An admin-reset cleanup provider's remove handler must return { removed: number }
detail: The mail and the answer of the admin reset name passkeys as removed only when the provider's remove handler reports a removal with `{ removed: number }`.
affects: adminResetCleanup, admin-reset
migration: A cleanup provider registered for the admin reset makes its remove handler return `{ removed: number }` with the number of passkeys it removed.
-->

<!-- kumiko-changes
feature: auth-mfa
type: fix
title: Admin reset always signs the member out here
detail: The reset revokes the member's sessions and access tokens in the tenant before the passkey provider runs. Before, a member who joined another tenant between count and removal kept sessions and was told the passkeys were gone.
-->
