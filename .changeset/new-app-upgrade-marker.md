---
"@cosmicdrift/kumiko-dev-server": patch
"create-kumiko-app": patch
---

A new app records the version it was created with, so its first `kumiko-upgrade` lists every step since then.

<!-- kumiko-changes
feature: dev-server
type: fix
title: A new app carries an upgrade marker from the start
detail: The scaffold writes `.kumiko/upgrade-state.json`. Without it the first `kumiko-upgrade` after a version bump took the raised version as its start and reported nothing new. Apps created earlier run the upgrade once with `--from <version they were created with>`.
affects: apps created with an earlier version that never ran `kumiko-upgrade --apply`
-->
