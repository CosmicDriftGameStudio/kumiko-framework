---
"@cosmicdrift/kumiko-bundled-features": patch
---

An admin asking for the deletion of a target above their reach now gets the neutral reach refusal and no longer learns that the target belongs to other tenants.

<!-- kumiko-changes
feature: user-data-rights
type: fix
title: reach check runs before the other-tenants answer
detail: `resolveAdminReachOverUser` checks outranking (global SystemAdmin, role rank) before the other-tenants case, and `request-deletion-for-user` runs the reach check first. Only in-reach members still get the 422 `member_of_other_tenants`.
-->
