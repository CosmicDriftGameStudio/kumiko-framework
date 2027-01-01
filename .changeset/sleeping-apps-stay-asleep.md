---
"@cosmicdrift/kumiko-bundled-features": patch
---

The collected mail wakes a sleeping app only when mail is waiting, and token warnings no longer wake it.

<!-- kumiko-changes
feature: delivery
type: fix
title: Collected mail and token warnings no longer wake a sleeping app needlessly
detail: The cron jobs `collected-mail` and `token-alerts` no longer wake a sleeping app. A new job `collected-mail-wake` wakes it at the next collection time while mail waits. Token warnings now look back 24 hours instead of 2, so a warning survives the sleep. Mail that is already waiting when this version is deployed has no wake job and goes out the next time the app is awake.
-->
