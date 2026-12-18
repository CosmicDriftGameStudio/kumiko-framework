---
"@cosmicdrift/kumiko-bundled-features": patch
---

The agent tool catalog keeps its translation lookup index only for the most recently used registry instead of for every registry. Processes that hold many registries, such as test runs, use far less memory (about 5.5 MB per registry). Tool names and descriptions are unchanged.

<!-- kumiko-changes
feature: bundled-features
type: fix
title: Agent tool labels cache only the last-used registry
detail: The label lookup indexes were cached per translations object in module-level WeakMaps, so test runs holding many registries kept about 5.5 MB per stack alive. They now hold a single slot for the last-used translations. Two registries queried alternately are re-indexed on each switch; labels are unchanged.
migration: None.
-->
