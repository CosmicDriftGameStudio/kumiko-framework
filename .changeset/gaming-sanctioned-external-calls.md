---
"@cosmicdrift/kumiko-gaming": minor
---

A muted or banned player can no longer cause the external calls of a refused handler.

<!-- kumiko-changes
feature: gaming
type: breaking
title: restrictWrites refuses handlers with a beforeTransaction phase in the refusing lists
detail: The beforeTransaction phase runs before the handler and so before the sanction is looked at, and a sanctioned player still caused its external calls and their cost. restrictWrites now throws at start when refusedWhenMuted or refusedWhenBanned names such a handler.
migration: If the start fails with "has a beforeTransaction phase", move the work of that phase into the handler, or list the handler in free if sanctioned players may cause it.
affects: @cosmicdrift/kumiko-gaming
-->
