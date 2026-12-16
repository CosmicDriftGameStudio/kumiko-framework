---
"@cosmicdrift/kumiko-bundled-features": patch
---

The reset revokes the member's sessions and access tokens in the tenant before the passkey provider runs, and the mail and the answer name passkeys as removed only when the provider reports a removal. Before, a member who joined another tenant between count and removal kept sessions and was told the passkeys were gone. A cleanup provider's remove handler must return { removed: number }.

<!-- kumiko-changes
feature: auth-mfa
type: fix
title: Admin reset always signs the member out here and reports removed passkeys by what was removed
detail: The reset revokes the member's sessions and access tokens in the tenant before the passkey provider runs, and the mail and the answer name passkeys as removed only when the provider reports a removal. Before, a member who joined another tenant between count and removal kept sessions and was told the passkeys were gone. A cleanup provider's remove handler must return { removed: number }.
affects: admin-reset, adminResetCleanup
migration: none
-->
