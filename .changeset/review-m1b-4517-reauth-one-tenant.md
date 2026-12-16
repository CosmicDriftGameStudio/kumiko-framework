---
"@cosmicdrift/kumiko-bundled-features": patch
---

A re-authentication that looks for the second factor in the user's other tenants now picks one tenant with an enrolled factor and verifies the code there, instead of trying the same code in every tenant. A wrong code no longer counts as one failed attempt per tenant.

<!-- kumiko-changes
feature: auth-passkey
type: fix
title: A second-factor re-check tries the code in one tenant only
detail: A re-authentication that looks for the second factor in the user's other tenants now picks one tenant with an enrolled factor and verifies the code there, instead of trying the same code in every tenant. A wrong code no longer counts as one failed attempt per tenant.
affects: reauth
migration: none
-->
