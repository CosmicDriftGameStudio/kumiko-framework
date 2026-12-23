---
"@cosmicdrift/kumiko-bundled-features": patch
---

A user with a global role such as `SystemAdmin` keeps it when the sign-in goes through a second factor. The session opened after an authenticator or mailed code only carried the tenant roles, because the roles column was read as text instead of a list. Two people confirming a mailed second factor at the same time no longer see a raw database error.

<!-- kumiko-changes
feature: auth-mfa
type: fix
title: A second factor no longer drops global roles from the session
-->
