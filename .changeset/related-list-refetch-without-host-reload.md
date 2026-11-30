---
"@cosmicdrift/kumiko-renderer": patch
---

A related list reloads after a row write when the host's refreshToken stayed the same.

<!-- kumiko-changes
feature: renderer
type: fix
title: Related list refetches itself when the host did not reload
detail: After a row write the list refetches itself unless the host reload actually changed the refreshToken, so a skipped or failed host reload no longer leaves stale rows.
-->
