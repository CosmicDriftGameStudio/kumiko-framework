---
"@cosmicdrift/kumiko-framework": patch
---

The metric for a consumer that needs an operator counts only consumers that no longer revive themselves.

<!-- kumiko-changes
feature: framework
type: fix
title: No false alarm for a dead event consumer that still revives itself
detail: kumiko_event_consumer_rearm_exhausted_total was counted as soon as a consumer went dead, although up to three automatic revivals were still ahead of it. It is now counted once, when the last revival is used up and somebody has to restart the consumer or skip the event.
-->
