---
"@cosmicdrift/kumiko-renderer": patch
---

Input typed while a row write runs is kept; the host is not reloaded over it.

<!-- kumiko-changes
feature: renderer
type: fix
title: Host reload after a row write checks unsaved input when the write finishes
detail: RenderEdit decided at render time whether to reload the host after a related-list row write, so input typed while the write ran was dropped by the reload. The check now runs when the write completes.
-->
