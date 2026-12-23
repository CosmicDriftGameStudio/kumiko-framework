---
"@cosmicdrift/kumiko-bundled-features": patch
---

Two confirms of the second factor at the same time: the second one gets `mfa_already_enabled` instead of the database error `unique_violation`.

<!-- kumiko-changes
feature: auth-mfa
type: fix
title: Confirming the second factor twice at once names the real reason
-->
