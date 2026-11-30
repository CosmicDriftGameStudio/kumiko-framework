---
"@cosmicdrift/kumiko-bundled-features": patch
---

`createUserDataRightsFeature({ selfService: false })` now also drops the anonymous `request-deletion-by-email` and `confirm-deletion-by-token` handlers, so a member can no longer start their own deletion through the email link. `cancel-deletion` and `cancel-deletion-by-token` stay.

<!-- kumiko-changes
feature: user-data-rights
type: fix
title: selfService false also removes the anonymous email deletion flow
detail: With `selfService: false`, `request-deletion-by-email` and `confirm-deletion-by-token` are no longer registered; they let a member start the grace period without the admin. The cancel links (`cancel-deletion`, `cancel-deletion-by-token`) keep working. Apps that mount the confirm screen can drop it together with `deletionVerifyUrl`.
-->
