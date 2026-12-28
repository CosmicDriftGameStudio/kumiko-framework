---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
---

Notification settings offer no undo when the change overwrote a setting that was only partly on.

<!-- kumiko-changes
feature: delivery
type: fix
title: Undo of a notification setting never switches things off
detail: A workspace that was partly on cannot be restored with one write. Undo used to switch it off; it is now not offered. groupByPreviousMode returns an empty map in that case.
-->
