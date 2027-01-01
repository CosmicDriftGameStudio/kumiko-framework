---
"@cosmicdrift/kumiko-framework": patch
---

The start warning about a missing SearchAdapter says what users actually see.

<!-- kumiko-changes
feature: framework
type: improvement
title: Clearer start warning when no search adapter is wired
detail: The search boxes of the affected entities stay hidden; only direct API calls with `search` get a 422 (search_adapter_not_wired).
-->
